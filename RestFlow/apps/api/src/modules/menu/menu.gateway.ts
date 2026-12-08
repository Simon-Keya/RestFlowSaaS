// apps/api/src/modules/menu/menu.gateway.ts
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
  namespace: '/menu',
  transports: ['websocket'],
})
export class MenuGateway implements OnGatewayConnection, OnGatewayDisconnect {
  private readonly logger = new Logger(MenuGateway.name);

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
      this.logger.log(`Menu connected: ${client.id} (${user.email}) shop:${scope.shopId}`);
      client.emit('connected', { message: 'Menu real-time connected' });
    } catch {
      client.emit('error', { message: 'Authentication failed' });
      client.disconnect(true);
    }
  }

  handleDisconnect(client: Socket) {
    this.logger.log(`Menu disconnected: ${client.id}`);
  }

  broadcastAvailabilityUpdate(
    menuId: string,
    availableQuantity: number,
    isAvailable: boolean,
    shopId: string,
  ) {
    if (!shopId?.trim()) return;
    this.server.to(`shop:${shopId}`).emit('menu_availability_updated', {
      shop_id: shopId,
      menu_id: menuId,
      available_quantity: availableQuantity,
      is_available: isAvailable,
      timestamp: new Date().toISOString(),
    });
  }
}