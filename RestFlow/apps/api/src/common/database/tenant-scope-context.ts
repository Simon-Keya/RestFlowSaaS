import { AsyncLocalStorage } from 'node:async_hooks';
import type { TenantDatabaseScope } from './tenant-transaction';

/** Request/job-local trusted tenant scope. Never populate from unverified headers or payloads. */
export class TenantScopeContext {
  private static readonly storage = new AsyncLocalStorage<TenantDatabaseScope>();

  static run<T>(scope: TenantDatabaseScope, callback: () => T): T {
    return this.storage.run(scope, callback);
  }

  static get(): TenantDatabaseScope | undefined {
    return this.storage.getStore();
  }
}
