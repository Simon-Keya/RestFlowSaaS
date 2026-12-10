// apps/api/src/modules/notifications/notifications.service.ts
import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { EventStoreService } from '../../core/event-store.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { NotificationsGateway } from './notifications.gateway';
import { CreateNotificationDto } from './dto/create-notification.dto';
import { TenantScopeContext } from '../../common/database/tenant-scope-context';
import { withTenantDatabaseScope } from '../../common/database/tenant-transaction';

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly eventStore: EventStoreService,
    private readonly notificationsGateway: NotificationsGateway,
    private readonly prisma: PrismaService,
  ) {}

  async createNotification(dto: CreateNotificationDto, actorUserId: string, shopId: string) {
    shopId = shopId?.trim();
    if (!shopId) throw new BadRequestException('Active shop context required');
    const scope = TenantScopeContext.get();
    if (!scope || scope.shopId !== shopId) throw new BadRequestException('Trusted tenant scope is required for notifications');
    const recipientMembership = await withTenantDatabaseScope(this.prisma, scope, (tx) => tx.membership.findFirst({
      where: {
        user_id: dto.user_id,
        tenant_id: scope.tenantId,
        is_active: true,
        tenant: { is: { status: 'ACTIVE' } },
        shops: { some: { shop: { is: { legacy_shop_id: shopId, is_active: true } } } },
      },
      select: { id: true },
    }));
    if (!recipientMembership) throw new BadRequestException('Notification recipient is not an active member of this branch');
    const notificationId = `NOTIF-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    const event = await this.eventStore.appendEvent({
      event_type: 'notification_created',
      actor_user_id: actorUserId,
      idempotency_key: `notification-${notificationId}`,
      payload: {
        ...dto,
        shop_id: shopId,
        notification_id: notificationId,
        read: false,
        created_at: new Date().toISOString(),
      },
    });

    // Real-time push
    this.notificationsGateway.sendToUser(dto.user_id, shopId, {
      id: notificationId,
      title: dto.title,
      message: dto.message,
      type: dto.type,
      priority: dto.priority,
      reference_id: dto.reference_id,
      timestamp: new Date().toISOString(),
    });

    this.logger.log(`Notification sent to user ${dto.user_id}: ${dto.title}`);

    return {
      success: true,
      notificationId,
      eventId: event.id,
      message: 'Notification sent successfully',
    };
  }

  async markAsRead(notificationId: string, userId: string) {
    // Mark as read in projection or event
    this.logger.log(
      `Notification ${notificationId} marked as read by ${userId}`,
    );
    return { success: true };
  }
}
