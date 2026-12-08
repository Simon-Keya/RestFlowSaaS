// apps/api/src/modules/finished-goods/finished-goods.gateway.ts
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
  namespace: '/finished-goods',
  transports: ['websocket'],
})
export class FinishedGoodsGateway
  implements OnGatewayConnection, OnGatewayDisconnect
{
  private readonly logger = new Logger(FinishedGoodsGateway.name);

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
      this.logger.log(`FinishedGoods connected: ${client.id} (${user.email}) shop:${scope.shopId}`);
      client.emit('connected', { message: 'Finished goods real-time connected' });
    } catch {
      client.emit('error', { message: 'Authentication failed' });
      client.disconnect(true);
    }
  }

  handleDisconnect(client: Socket) {
    this.logger.log(`FinishedGoods disconnected: ${client.id}`);
  }

  broadcastStockUpdate(
    itemId: string,
    change: number,
    batchNumber: string | undefined,
    shopId: string,
  ) {
    if (!shopId?.trim()) return;
    this.server.to(`shop:${shopId}`).emit('stock_updated', {
      shop_id: shopId,
      item_id: itemId,
      batch_number: batchNumber,
      change,
      timestamp: new Date().toISOString(),
    });
  }

  broadcastLowStockAlert(
    itemId: string,
    itemName: string,
    currentStock: number,
    shopId: string,
  ) {
    if (!shopId?.trim()) return;
    this.server.to(`shop:${shopId}`).emit('low_stock_alert', {
      shop_id: shopId,
      item_id: itemId,
      item_name: itemName,
      current_stock: currentStock,
      message: `Low stock alert for ${itemName} (${currentStock} left)`,
      timestamp: new Date().toISOString(),
    });
  }
}