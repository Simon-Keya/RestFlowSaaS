// apps/mobile/src/lib/offline/queueManager.ts
import AsyncStorage from '@react-native-async-storage/async-storage';
import { STORAGE_KEYS } from '../constants';
import { useAuthStore } from '../../features/auth/authStore';

export type OfflineModule =
  | 'receive'
  | 'refill'
  | 'production'
  | 'waste'
  | 'pos'
  | 'payment'
  | 'finished_goods'
  | 'menu';

export type PendingAction = {
  id: string;
  module: OfflineModule;
  endpoint: string;
  method: 'POST' | 'PUT' | 'PATCH';
  payload: Record<string, unknown>;
  /** Client-generated stable key for server idempotency */
  idempotencyKey?: string;
  createdAt: string;
  retries: number;
  lastError?: string;
  status?: 'pending' | 'needs_review';
};

const QUEUE_KEY = STORAGE_KEYS.OFFLINE_QUEUE || 'restflow_offline_queue';
const DEAD_LETTER_KEY = 'restflow_offline_dead_letter';
const ACTIVE_SHOP_KEY_PREFIX = 'restflow_active_legacy_shop_id:';

/**
 * Offline writes are partitioned by authenticated user and selected shop.
 * The old unscoped keys are intentionally not read: replaying legacy queued
 * writes under a different login could mutate the wrong tenant.
 */
type QueueScope = string;
const MAX_RETRIES = 5;

export class QueueManager {
  static async getScope(): Promise<QueueScope | null> {
    const userId = useAuthStore.getState().user?.id;
    if (!userId) return null;

    const authState = useAuthStore.getState();
    let shopId = authState.activeShopId || authState.user?.shopId || authState.user?.shop_id || '';
    try {
      const saved = await AsyncStorage.getItem(`${ACTIVE_SHOP_KEY_PREFIX}${encodeURIComponent(userId)}`);
      if (saved?.trim()) shopId = saved.trim();
    } catch {
      // Continue with the authenticated account's explicit primary branch.
    }
    if (!shopId.trim()) return null;
    return `${encodeURIComponent(userId)}:${encodeURIComponent(shopId)}`;
  }

  private static async resolveScope(scope?: QueueScope): Promise<QueueScope | null> {
    return scope || (await this.getScope());
  }

  private static queueStorageKey(scope: QueueScope): string {
    return `${QUEUE_KEY}:${scope}`;
  }

  private static deadLetterStorageKey(scope: QueueScope): string {
    return `${DEAD_LETTER_KEY}:${scope}`;
  }

  static isSafeEndpoint(endpoint: string): boolean {
    // Queued writes must stay on the configured API origin. Reject absolute
    // URLs, protocol-relative URLs, and backslash URL-parser ambiguities.
    return endpoint.startsWith('/') && !endpoint.startsWith('//') && !endpoint.includes('\\');
  }

  static async getQueue(scope?: QueueScope): Promise<PendingAction[]> {
    const resolvedScope = await this.resolveScope(scope);
    if (!resolvedScope) return [];
    const data = await AsyncStorage.getItem(this.queueStorageKey(resolvedScope));
    if (!data) return [];
    let parsed: unknown;
    try {
      parsed = JSON.parse(data);
    } catch (error) {
      // Never turn corrupted persisted data into an empty queue: that would
      // make unsynchronized sales appear to have disappeared.
      throw new Error(`Offline queue is unreadable; original storage was preserved (${String(error)})`);
    }
    if (!Array.isArray(parsed)) {
      throw new Error('Offline queue has an invalid structure; original storage was preserved');
    }
    return parsed.map((entry, index) => {
      if (!entry || typeof entry !== 'object') {
        return {
          id: `corrupt-${index}`,
          module: 'pos' as OfflineModule,
          endpoint: '',
          method: 'POST' as const,
          payload: { preserved_unparsed_entry: entry },
          createdAt: new Date(0).toISOString(),
          retries: 0,
          status: 'needs_review' as const,
          lastError: 'Stored queue entry is malformed; recover it manually before clearing storage',
        };
      }
      const action = entry as Partial<PendingAction>;
      if (typeof action.id !== 'string' || typeof action.endpoint !== 'string' ||
          !['POST', 'PUT', 'PATCH'].includes(String(action.method)) ||
          !action.payload || typeof action.payload !== 'object' || Array.isArray(action.payload)) {
        return {
          ...(entry as Record<string, unknown>),
          id: typeof action.id === 'string' ? action.id : `corrupt-${index}`,
          module: (action.module || 'pos') as OfflineModule,
          endpoint: typeof action.endpoint === 'string' ? action.endpoint : '',
          method: ['POST', 'PUT', 'PATCH'].includes(String(action.method)) ? action.method as PendingAction['method'] : 'POST',
          payload: action.payload && typeof action.payload === 'object' ? action.payload as Record<string, unknown> : { preserved_malformed_payload: action.payload },
          createdAt: typeof action.createdAt === 'string' ? action.createdAt : new Date(0).toISOString(),
          retries: Number.isInteger(action.retries) && Number(action.retries) >= 0 ? Number(action.retries) : 0,
          status: 'needs_review' as const,
          lastError: 'Stored queue entry is malformed; operator review required',
        } as PendingAction;
      }
      return { ...action, status: action.status === 'needs_review' ? 'needs_review' : 'pending' } as PendingAction;
    });
  }

  static async saveQueue(queue: PendingAction[], scope?: QueueScope): Promise<void> {
    const resolvedScope = await this.resolveScope(scope);
    if (!resolvedScope) throw new Error('Cannot persist offline actions without an authenticated user');
    await AsyncStorage.setItem(this.queueStorageKey(resolvedScope), JSON.stringify(queue));
  }

  static async getDeadLetter(scope?: QueueScope): Promise<PendingAction[]> {
    const resolvedScope = await this.resolveScope(scope);
    if (!resolvedScope) return [];
    try {
      const data = await AsyncStorage.getItem(this.deadLetterStorageKey(resolvedScope));
      return data ? JSON.parse(data) : [];
    } catch {
      return [];
    }
  }

  static async saveDeadLetter(items: PendingAction[], scope?: QueueScope): Promise<void> {
    const resolvedScope = await this.resolveScope(scope);
    if (!resolvedScope) throw new Error('Cannot persist offline actions without an authenticated user');
    await AsyncStorage.setItem(this.deadLetterStorageKey(resolvedScope), JSON.stringify(items));
  }

  /**
   * Build a stable fingerprint for duplicate detection.
   * Prefer idempotencyKey when available.
   */
  private static fingerprint(action: {
    module: string;
    endpoint: string;
    payload: Record<string, unknown>;
    idempotencyKey?: string;
  }): string {
    if (action.idempotencyKey) {
      return `key:${action.idempotencyKey}`;
    }

    return JSON.stringify({
      module: action.module,
      endpoint: action.endpoint,
      payload: action.payload,
    });
  }

  static async addToQueue(
    action: Omit<PendingAction, 'id' | 'createdAt' | 'retries'>,
  ): Promise<PendingAction> {
    const scope = await this.getScope();
    if (!scope) throw new Error('Sign in before queuing offline actions');
    if (!this.isSafeEndpoint(action.endpoint)) {
      throw new Error('Offline action endpoint must be a same-origin API path');
    }
    const queue = await this.getQueue(scope);
    const fp = this.fingerprint(action);

    const existing = queue.find((item) => this.fingerprint(item) === fp);
    if (existing) {
      console.log('Offline action already queued — skipping duplicate');
      return existing;
    }

    const id = `offline-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    const newAction: PendingAction = {
      ...action,
      id,
      // Persist a stable idempotency key with the outbox record even when
      // callers did not provide one. Every retry reuses this exact key.
      idempotencyKey: action.idempotencyKey || id,
      createdAt: new Date().toISOString(),
      retries: 0,
      status: 'pending',
    };

    queue.push(newAction);
    await this.saveQueue(queue, scope);
    return newAction;
  }

  static async removeFromQueue(id: string, scope?: QueueScope): Promise<void> {
    const resolvedScope = await this.resolveScope(scope);
    if (!resolvedScope) return;
    const queue = await this.getQueue(resolvedScope);
    await this.saveQueue(queue.filter((item) => item.id !== id), resolvedScope);
  }

  static async updateAction(
    id: string,
    updates: Partial<PendingAction>,
    scope?: QueueScope,
  ): Promise<void> {
    const resolvedScope = await this.resolveScope(scope);
    if (!resolvedScope) return;
    const queue = await this.getQueue(resolvedScope);
    const updated = queue.map((item) =>
      item.id === id ? { ...item, ...updates } : item,
    );
    await this.saveQueue(updated, resolvedScope);
  }

  static async markNeedsReview(id: string, errorMessage: string, scope?: QueueScope): Promise<void> {
    await this.updateAction(id, { status: 'needs_review', lastError: errorMessage }, scope);
  }

  static async retryNeedsReview(id: string, scope?: QueueScope): Promise<boolean> {
    const resolvedScope = await this.resolveScope(scope);
    if (!resolvedScope) return false;
    const queue = await this.getQueue(resolvedScope);
    const item = queue.find((entry) => entry.id === id);
    if (!item || item.status !== 'needs_review') return false;
    item.status = 'pending';
    item.lastError = undefined;
    item.retries = 0;
    await this.saveQueue(queue, resolvedScope);
    return true;
  }

  /**
   * Increment retry count. After MAX_RETRIES, move to dead-letter queue
   * instead of silently dropping (so failures remain inspectable).
   */
  static async incrementRetry(
    id: string,
    errorMessage?: string,
    scope?: QueueScope,
  ): Promise<boolean> {
    const resolvedScope = await this.resolveScope(scope);
    if (!resolvedScope) return false;
    const queue = await this.getQueue(resolvedScope);
    const item = queue.find((q) => q.id === id);
    if (!item) return false;

    item.retries += 1;
    item.lastError = errorMessage;

    if (item.retries >= MAX_RETRIES) {
      const remaining = queue.filter((q) => q.id !== id);

      // Copy to the dead-letter store first. AsyncStorage has no cross-key
      // transaction: copy-first can temporarily duplicate an item after a
      // crash, but remove-first could permanently lose an unsynced operation.
      const dead = await this.getDeadLetter(resolvedScope);
      if (!dead.some((entry) => entry.id === item.id)) {
        dead.push({ ...item, status: 'needs_review' });
        await this.saveDeadLetter(dead, resolvedScope);
      }
      await this.saveQueue(remaining, resolvedScope);

      console.warn(
        `Moved offline action to dead-letter after ${MAX_RETRIES} retries:`,
        id,
      );
      return false;
    }

    await this.saveQueue(queue, resolvedScope);
    return true;
  }

  static async clearQueue(scope?: QueueScope): Promise<void> {
    const resolvedScope = await this.resolveScope(scope);
    if (resolvedScope) await AsyncStorage.removeItem(this.queueStorageKey(resolvedScope));
  }

  static async clearDeadLetter(scope?: QueueScope): Promise<void> {
    const resolvedScope = await this.resolveScope(scope);
    if (resolvedScope) await AsyncStorage.removeItem(this.deadLetterStorageKey(resolvedScope));
  }

  static async getPendingCount(scope?: QueueScope): Promise<number> {
    const queue = await this.getQueue(scope);
    return queue.length;
  }

  static async getDeadLetterCount(scope?: QueueScope): Promise<number> {
    const dead = await this.getDeadLetter(scope);
    return dead.length;
  }
}