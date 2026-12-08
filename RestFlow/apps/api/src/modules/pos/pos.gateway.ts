import {
  WebSocketGateway,
  WebSocketServer,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  MessageBody,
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

interface PosSocketData {
  user?: {
    email?: string;
    role?: string;
    sub?: string;
    shopId?: string;
    [key: string]: unknown;
  };
  shopId?: string;
}

@WebSocketGateway({
  cors: { origin: wsCorsOrigin(), credentials: true },
  allowRequest: (req, callback) => callback(null, isWsOriginAllowed(req.headers.origin)),
  namespace: '/pos',
  transports: ['websocket'],
})
export class PosGateway implements OnGatewayConnection, OnGatewayDisconnect {
  private readonly logger = new Logger(PosGateway.name);

  @WebSocketServer()
  server!: Server;

  constructor(
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  async handleConnection(client: Socket) {
    try {
      const user = authenticateWsClient(
        client,
        this.jwtService,
        this.configService,
      );
      const requestedShop =
        (client.handshake.query?.shopId as string) ||
        (client.handshake.auth?.shopId as string) ||
        user.shop_id ||
        '';
      const scope = await authorizeWsShop(this.prisma, user.sub, requestedShop);
      const data = client.data as PosSocketData;
      data.user = {
        ...user,
        role: wsRoleToUserRole(scope.role),
        shopId: scope.shopId,
        shop_id: scope.shopId,
        tenant_id: scope.tenantId,
        membership_id: scope.membershipId,
      };
      data.shopId = scope.shopId;
      await client.join(`shop:${scope.shopId}`);
      this.logger.log(`POS connected: ${client.id} shop:${scope.shopId}`);
      client.emit('connected', {
        message: 'POS real-time connected',
        namespace: '/pos',
        shopId: scope.shopId,
      });
    } catch {
      client.emit('error', { message: 'Authentication failed' });
      client.disconnect(true);
    }
  }

  handleDisconnect(client: Socket) {
    this.logger.log(`POS disconnected: ${client.id}`);
  }

  @SubscribeMessage('join_shop')
  async handleJoinShop(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { shopId?: string } | undefined,
  ) {
    const data = client.data as PosSocketData;
    const shopId = String(body?.shopId ?? data.shopId ?? data.user?.shopId ?? '').trim();
    try {
      const scope = await authorizeWsShop(this.prisma, data.user?.sub ?? '', shopId);
      if (data.shopId) {
        await client.leave(`shop:${data.shopId}`);
        await client.leave(`kitchen:${data.shopId}`);
      }
      data.shopId = scope.shopId;
      if (data.user) {
        data.user = {
          ...data.user,
          role: wsRoleToUserRole(scope.role),
          shopId: scope.shopId,
          shop_id: scope.shopId,
          tenant_id: scope.tenantId,
          membership_id: scope.membershipId,
        };
      }
      await client.join(`shop:${scope.shopId}`);
      await client.join(`kitchen:${scope.shopId}`);
      client.emit('room_joined', { room: `shop:${scope.shopId}`, kitchen: true });
    } catch {
      client.emit('error', { message: 'Shop access denied' });
    }
  }

  @SubscribeMessage('join_kitchen')
  async handleJoinKitchen(@ConnectedSocket() client: Socket) {
    const data = client.data as PosSocketData;
    const role = String(data.user?.role ?? '').toUpperCase();
    if (['KITCHEN', 'MANAGER', 'ADMIN', 'POS'].includes(role)) {
      const shopId = data.shopId;
      if (!shopId) {
        client.emit('error', { message: 'Active shop selection required' });
        return;
      }
      await client.join(`kitchen:${shopId}`);
      client.emit('joined_kitchen', { message: 'Joined kitchen room', shopId });
    } else {
      client.emit('error', { message: 'Unauthorized for kitchen display' });
    }
  }

  /** New order placed (POS) — shop room + kitchen */
  broadcastOrderCreated(
    orderData: Record<string, unknown>,
    shopId?: string,
  ) {
    const effectiveShopId = String(orderData.shop_id ?? shopId ?? '').trim();
    if (!effectiveShopId) return;
    const payload = {
      ...orderData,
      shop_id: effectiveShopId,
      timestamp: orderData.timestamp ?? new Date().toISOString(),
    };
    this.server.to(`shop:${effectiveShopId}`).emit('order_created', payload);
    this.server.to(`kitchen:${effectiveShopId}`).emit('kitchen_new_order', payload);
  }

  broadcastNewOrder(orderData: unknown) {
    const data = (orderData ?? {}) as Record<string, unknown>;
    const shopId = String(data.shop_id ?? data.shopId ?? '').trim();
    if (!shopId) return;
    this.broadcastOrderCreated(data, shopId);
  }

  broadcastOrderStatusUpdate(
    orderId: string,
    status: string,
    extra: Record<string, unknown> = {},
  ) {
    const shopId = String(extra.shop_id ?? extra.shopId ?? '').trim();
    if (!shopId) return;
    const payload = {
      order_id: orderId,
      status,
      ...extra,
      shop_id: shopId,
      timestamp: new Date().toISOString(),
    };
    this.server.to(`shop:${shopId}`).emit('order_status_updated', payload);
  }
}
