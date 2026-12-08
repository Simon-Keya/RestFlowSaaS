// apps/api/src/modules/notifications/notifications.gateway.ts
import {
  WebSocketGateway,
  WebSocketServer,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  ConnectedSocket,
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
  namespace: '/notifications',
  transports: ['websocket'],
})
export class NotificationsGateway
  implements OnGatewayConnection, OnGatewayDisconnect
{
  private readonly logger = new Logger(NotificationsGateway.name);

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
      client.data.tenantId = scope.tenantId;
      client.join(`user:${user.sub}:shop:${scope.shopId}`);
      client.join(`shop:${scope.shopId}`);
      this.logger.log(`Notifications connected: ${client.id} (${user.email})`);
      client.emit('connected', {
        message: 'Notifications real-time connected',
      });
    } catch {
      client.emit('error', { message: 'Authentication failed' });
      client.disconnect(true);
    }
  }

  handleDisconnect(client: Socket) {
    this.logger.log(`Notifications disconnected: ${client.id}`);
  }

  sendToUser(userId: string, shopId: string, notification: unknown) {
    const selectedShop = shopId?.trim();
    if (!userId || !selectedShop) return;
    this.server.to(`user:${userId}:shop:${selectedShop}`).emit('notification', notification);
  }

  broadcastToShop(shopId: string, notification: unknown) {
    const selectedShop = shopId?.trim();
    if (!selectedShop) return;
    this.server.to(`shop:${selectedShop}`).emit('notification', notification);
  }

  @SubscribeMessage('join_user_room')
  handleJoinUserRoom(@ConnectedSocket() client: Socket) {
    const userId = client.data.user?.sub as string | undefined;
    const shopId = String(client.data.shopId ?? '');
    if (userId && shopId) {
      client.join(`user:${userId}:shop:${shopId}`);
      client.emit('joined_user_room', { userId, shopId });
    }
  }
}