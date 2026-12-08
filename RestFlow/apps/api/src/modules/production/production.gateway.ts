// apps/api/src/modules/production/production.gateway.ts
import {
  WebSocketGateway,
  WebSocketServer,
  OnGatewayConnection,
  OnGatewayDisconnect,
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
  namespace: '/production',
  transports: ['websocket'],
})
export class ProductionGateway
  implements OnGatewayConnection, OnGatewayDisconnect
{
  private readonly logger = new Logger(ProductionGateway.name);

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
      this.logger.log(`Production connected: ${client.id} (${user.email}) shop:${scope.shopId}`);
      client.emit('connected', { message: 'Production real-time connected' });
    } catch {
      client.emit('error', { message: 'Authentication failed' });
      client.disconnect(true);
    }
  }

  handleDisconnect(client: Socket) {
    this.logger.log(`Production disconnected: ${client.id}`);
  }

  broadcastProductionStarted(data: Record<string, unknown>) {
    const shopId = String(data.shop_id ?? data.shopId ?? '').trim();
    if (!shopId) return;
    this.server.to(`shop:${shopId}`).emit('production_started', data);
  }

  broadcastProductionFinished(data: Record<string, unknown>) {
    const shopId = String(data.shop_id ?? data.shopId ?? '').trim();
    if (!shopId) return;
    this.server.to(`shop:${shopId}`).emit('production_finished', data);
  }

  broadcastYieldUpdate(
    productionId: string,
    yieldPercentage: number,
    wasteQuantity: number,
    shopId: string,
  ) {
    if (!shopId?.trim()) return;
    this.server.to(`shop:${shopId}`).emit('production_yield_update', {
      shop_id: shopId,
      production_id: productionId,
      yield_percentage: yieldPercentage,
      waste_quantity: wasteQuantity,
      timestamp: new Date().toISOString(),
    });
  }
}