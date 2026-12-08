// apps/api/src/modules/waste/waste.gateway.ts
import {
  WebSocketGateway,
  WebSocketServer,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  ConnectedSocket,
  MessageBody,
} from '@nestjs/websockets';
import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { Server, Socket } from 'socket.io';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  authenticateWsClient,
  isWsOriginAllowed,
  authorizeWsShop,
  wsCorsOrigin,
  wsRoleToUserRole,
} from '../../common/websockets/ws-auth.util';

@WebSocketGateway({
  cors: { origin: wsCorsOrigin(), credentials: true },
  allowRequest: (req, callback) => callback(null, isWsOriginAllowed(req.headers.origin)),
  namespace: '/waste',
  transports: ['websocket'],
})
export class WasteGateway implements OnGatewayConnection, OnGatewayDisconnect {
  private readonly logger = new Logger(WasteGateway.name);

  @WebSocketServer()
  server: Server;

  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  async handleConnection(client: Socket) {
    try {
      const user = authenticateWsClient(client, this.jwtService, this.configService);
      const requestedShop = String(client.handshake.query?.shopId ?? client.handshake.auth?.shopId ?? user.shop_id ?? '');
      const scope = await authorizeWsShop(this.prisma, user.sub, requestedShop);
      client.data.user = { ...user, role: wsRoleToUserRole(scope.role), shop_id: scope.shopId, tenant_id: scope.tenantId, membership_id: scope.membershipId };
      client.data.shopId = scope.shopId;
      await client.join(`shop:${scope.shopId}`);
      this.logger.log(`Waste connected: ${client.id} (${user.email}) shop:${scope.shopId}`);
      client.emit('connected', { message: 'Waste real-time connected' });
    } catch {
      client.emit('error', { message: 'Authentication failed' });
      client.disconnect(true);
    }
  }

  handleDisconnect(client: Socket) {
    this.logger.log(`Waste disconnected: ${client.id}`);
  }

  broadcastWasteRecorded(wasteData: Record<string, any>) {
    const shopId = String(wasteData.shop_id ?? wasteData.shopId ?? '').trim();
    if (!shopId) return;
    this.server.to(`shop:${shopId}`).emit('waste_recorded', wasteData);

    if (
      wasteData.severity === 'critical' ||
      Number(wasteData.total_waste_value) > 5000
    ) {
      this.server.to(`shop:${shopId}`).emit('critical_waste_alert', {
        id: wasteData.waste_id,
        message: 'CRITICAL WASTE ALERT',
        item: wasteData.item_name,
        quantity: wasteData.quantity_wasted,
        value: wasteData.total_waste_value,
        reason: wasteData.waste_reason,
        timestamp: new Date().toISOString(),
      });
    }
  }

  @SubscribeMessage('join_room')
  handleJoinRoom(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { room: string },
  ) {
    const shopId = String(client.data.shopId ?? '');
    if (!shopId || data?.room !== `shop:${shopId}`) {
      client.emit('error', { message: 'Room access denied' });
      return;
    }
    client.join(`shop:${shopId}`);
    client.emit('room_joined', { room: `shop:${shopId}` });
  }
}