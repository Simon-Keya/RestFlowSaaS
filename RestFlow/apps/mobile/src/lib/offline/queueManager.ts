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
  idempotencyKey: string;
  createdAt: string;
  retries: number;
  lastError?: string;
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
    // URLs, protocol-relative URLs, backslash URL-parser ambiguities and query
    // fragments that could obscure route matching.
    return endpoint.startsWith('/') && !endpoint.startsWith('//') && !endpoint.includes('\\') && !endpoint.includes('?') && !endpoint.includes('#');
  }

  /** Exact allowlist for the only mobile workflows currently designed for offline replay. */
  static isAllowedAction(module: OfflineModule, method: PendingAction['method'], endpoint: string): boolean {
    if (method !== 'POST' || !this.isSafeEndpoint(endpoint)) return false;
    const allowed: Record<OfflineModule, readonly string[]> = {
      receive: ['/received'],
      refill: ['/refill/request'],
      production: ['/production/start', '/production/finish'],
      waste: ['/waste/record'],
      pos: ['/pos/order'],
      finished_goods: ['/finished-goods', '/finished-goods/adjust'],
      payment: [],
      menu: [],
    };
    return allowed[module]?.includes(endpoint) === true;
  }

  static async getQueue(scope?: QueueScope): Promise<PendingAction[]> {
    const resolvedScope = await this.resolveScope(scope);
    if (!resolvedScope) return [];
    try {
      const data = await AsyncStorage.getItem(this.queueStorageKey(resolvedScope));
      return data ? JSON.parse(data) : [];
    } catch (error) {
      console.error('Failed to load offline queue', error);
      return [];
    }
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
    idempotencyKey: string;
  }): string {
    if (action.idempotencyKey) {
      return `key:${action.module}:${action.endpoint}:${action.idempotencyKey}`;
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
    if (!this.isAllowedAction(action.module, action.method, action.endpoint)) {
      throw new Error('Offline action is not on the approved module, method and endpoint allowlist');
    }
    if (typeof action.idempotencyKey !== 'string' || !action.idempotencyKey.trim()) {
      throw new Error('Offline actions require a stable idempotency key');
    }
    const queue = await this.getQueue(scope);
    const fp = this.fingerprint(action);

    const existing = queue.find((item) => this.fingerprint(item) === fp);
    if (existing) {
      console.log('Offline action already queued — skipping duplicate');
      return existing;
    }

    const newAction: PendingAction = {
      ...action,
      id: `offline-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      createdAt: new Date().toISOString(),
      retries: 0,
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
      // Persist the recovery copy first. A crash between writes may leave the
      // item in both stores, but must never lose the user's queued operation.
      const dead = await this.getDeadLetter(resolvedScope);
      if (!dead.some((entry) => entry.id === item.id)) {
        dead.push({ ...item });
        await this.saveDeadLetter(dead, resolvedScope);
      }
      const remaining = queue.filter((q) => q.id !== id);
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