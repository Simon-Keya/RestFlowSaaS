// apps/mobile/src/features/offline/syncService.ts
import apiClient from '../../api/apiClient';
import { QueueManager, PendingAction } from '../../lib/offline/queueManager';
import { useAuthStore } from '../auth/authStore';
import { getAuthToken } from '../../lib/tokenStorage';

export type SyncResult = {
  success: number;
  failed: number;
  needsReview: number;
  remaining: number;
};

export class SyncService {
  /**
   * Sync all pending actions one-by-one.
   * Successful items are removed; failed items get a retry increment.
   */
  static async syncAll(): Promise<SyncResult> {
    const scope = await QueueManager.getScope();
    if (!scope) return { success: 0, failed: 0, needsReview: 0, remaining: 0 };

    const token = useAuthStore.getState().token || (await getAuthToken());
    if (!token) return { success: 0, failed: 0, needsReview: 0, remaining: 0 };

    const queue = await QueueManager.getQueue(scope);

    if (queue.length === 0) {
      return { success: 0, failed: 0, needsReview: 0, remaining: 0 };
    }

    let success = 0;
    let failed = 0;

    // Process sequentially to avoid overwhelming the server
    for (const action of queue) {
      // Conflicts remain durable and visible until an operator reviews them.
      if (action.status === 'needs_review') continue;
      // Stop when the authenticated user or selected shop changes mid-sync.
      if ((await QueueManager.getScope()) !== scope) break;
      const ok = await this.syncOne(action, scope, token);
      if (ok) success += 1;
      else failed += 1;
    }

    const remainingQueue = await QueueManager.getQueue(scope);
    const remaining = remainingQueue.length;
    const needsReview = remainingQueue.filter((item) => item.status === 'needs_review').length;

    return { success, failed, needsReview, remaining };
  }

  static async syncOne(action: PendingAction, scope?: string, token?: string): Promise<boolean> {
    try {
      // Validate persisted records again: AsyncStorage is not a trusted boundary.
      if (!QueueManager.isSafeEndpoint(action.endpoint)) {
        await QueueManager.incrementRetry(
          action.id,
          'Rejected unsafe offline endpoint; manual recovery required',
          scope,
        );
        return false;
      }

      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      if (scope) {
        const encodedShopId = scope.split(':').slice(1).join(':');
        const shopId = decodeURIComponent(encodedShopId || '');
        if (!shopId || shopId === 'default') {
          throw new Error('Offline replay refused: the queued action has no explicit shop scope');
        }
        headers['X-Shop-ID'] = shopId;
      }

      if (!action.idempotencyKey) {
        await QueueManager.markNeedsReview(action.id, 'Offline action is missing its persisted idempotency key; manual recovery required', scope);
        return false;
      }
      headers['Idempotency-Key'] = action.idempotencyKey;

      await apiClient.request({
        url: action.endpoint,
        method: action.method,
        data: action.payload,
        headers,
      });

      await QueueManager.removeFromQueue(action.id, scope);
      console.log(`✅ Synced offline action: ${action.module} ${action.id}`);
      return true;
    } catch (error: any) {
      const message =
        error?.response?.data?.message || error?.message || 'Sync failed';

      // A generic HTTP 409 is not proof of an idempotent replay. It may
      // represent stock contention, a business-rule conflict, or a duplicate
      // resource with different content. Only remove the action when the API
      // explicitly confirms that this idempotency key was already processed.
      const responseData = error?.response?.data;
      const confirmedReplay =
        error?.response?.status === 409 &&
        (responseData?.idempotentReplay === true ||
          responseData?.alreadyProcessed === true);

      if (confirmedReplay) {
        await QueueManager.removeFromQueue(action.id, scope);
        console.log(`♻️ Server-confirmed idempotent replay: ${action.id}`);
        return true;
      }

      const status = error?.response?.status;
      if (status === 409 || status === 400 || status === 403 || status === 404 || status === 422) {
        // These responses need an operator decision or a refreshed authorization
        // context. Never discard the operation or blindly replay it.
        await QueueManager.markNeedsReview(action.id, message, scope);
        console.warn(`Offline action requires review (${status}): ${action.id}`, message);
        return false;
      }

      await QueueManager.incrementRetry(action.id, message, scope);
      console.warn(`❌ Failed offline action ${action.id}:`, message);
      return false;
    }
  }
}