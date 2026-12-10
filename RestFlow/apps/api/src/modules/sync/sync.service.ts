// apps/api/src/modules/sync/sync.service.ts
import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { EventStoreService } from '../../core/event-store.service';
import { TenantScopeContext } from '../../common/database/tenant-scope-context';

export type SyncAction = {
  module: string;
  endpoint: string;
  method: string;
  payload: Record<string, unknown>;
  /** Stable client-generated id for this queued action */
  client_id: string;
  /** Optional client-derived key (preferred when present) */
  idempotency_key?: string;
};

@Injectable()
export class SyncService {
  private readonly logger = new Logger(SyncService.name);

  constructor(private readonly eventStore: EventStoreService) {}

  /**
   * Acknowledge bulk offline uploads.
   *
   * Note: Primary offline path on mobile posts to domain endpoints
   * (/received, /pos/order, etc.). This bulk endpoint records a
   * non-projection audit event per action so retries stay idempotent.
   * It does NOT invent stock movements (those belong to domain services).
   */
  async bulkSync(actions: SyncAction[], actorUserId: string, selectedShopId: string) {
    const shopId = selectedShopId?.trim();
    if (!shopId) throw new BadRequestException('Active shop context required');
    const scope = TenantScopeContext.get();
    if (!scope || scope.shopId !== shopId) throw new BadRequestException('Trusted tenant scope is required for offline synchronization');
    if (!Array.isArray(actions) || actions.length === 0 || actions.length > 100) {
      throw new BadRequestException('Offline sync requires between 1 and 100 actions');
    }
    const seenClientIds = new Set<string>();
    for (const action of actions) {
      if (!action || typeof action.client_id !== 'string' || !action.client_id.trim() || action.client_id.length > 128) {
        throw new BadRequestException('Every offline action requires a stable client_id of at most 128 characters');
      }
      if (seenClientIds.has(action.client_id)) throw new BadRequestException(`Duplicate client_id in sync batch: ${action.client_id}`);
      seenClientIds.add(action.client_id);
      if (!['receive', 'refill', 'production', 'waste', 'pos', 'payment', 'finished_goods', 'menu'].includes(action.module)) {
        throw new BadRequestException(`Unsupported offline module: ${action.module}`);
      }
      if (!['POST', 'PUT', 'PATCH'].includes(action.method)) throw new BadRequestException('Unsupported offline HTTP method');
      if (typeof action.endpoint !== 'string' || !action.endpoint.startsWith('/') || action.endpoint.startsWith('//') || action.endpoint.includes('\\')) {
        throw new BadRequestException('Offline endpoint must be a same-origin API path');
      }
      if (action.idempotency_key && action.idempotency_key.length > 200) throw new BadRequestException('Offline idempotency key is too long');
      if (!action.payload || typeof action.payload !== 'object' || Array.isArray(action.payload)) throw new BadRequestException('Offline action payload must be an object');
    }
    const results: Array<{
      client_id: string;
      success: boolean;
      eventId?: string;
      error?: string;
    }> = [];

    for (const action of actions) {
      try {
        // Unique per action — never only module+client
        const idempotencyKey =
          action.idempotency_key ||
          `sync-${action.module}-${action.client_id}`;

        const event = await this.eventStore.appendEvent({
          event_type: 'client_sync_ack',
          actor_user_id: actorUserId,
          idempotency_key: idempotencyKey,
          item_id:
            typeof action.payload?.item_id === 'string'
              ? action.payload.item_id
              : undefined,
          payload: {
            shop_id: shopId,
            module: action.module,
            endpoint: action.endpoint,
            method: action.method,
            client_id: action.client_id,
            body: action.payload,
          },
        });

        results.push({
          client_id: action.client_id,
          success: true,
          eventId: event.id,
        });
      } catch (error: any) {
        this.logger.warn(
          `Bulk sync item failed (${action.client_id}): ${error?.message}`,
        );
        results.push({
          client_id: action.client_id,
          success: false,
          error: error?.message || 'Sync failed',
        });
      }
    }

    return {
      success: true,
      processed: results.length,
      succeeded: results.filter((r) => r.success).length,
      failed: results.filter((r) => !r.success).length,
      results,
    };
  }
}