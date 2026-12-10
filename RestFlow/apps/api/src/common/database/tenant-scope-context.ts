import { AsyncLocalStorage } from 'node:async_hooks';
import type { TenantDatabaseScope } from './tenant-transaction';

type ScopeStore = { tenantScope?: TenantDatabaseScope };

/**
 * Request-local trusted tenant scope. The store is created by middleware
 * before guards execute; only ShopScopeGuard or an explicitly trusted worker
 * bootstrap may populate it. AsyncLocalStorage prevents cross-request leakage.
 */
export class TenantScopeContext {
  private static readonly storage = new AsyncLocalStorage<ScopeStore>();

  static run<T>(callback: () => T): T {
    return this.storage.run({}, callback);
  }

  static set(scope: TenantDatabaseScope): void {
    const store = this.storage.getStore();
    if (!store) throw new Error('Tenant scope context middleware is not installed');
    store.tenantScope = Object.freeze({ ...scope });
  }

  static get(): TenantDatabaseScope | undefined {
    return this.storage.getStore()?.tenantScope;
  }
}
