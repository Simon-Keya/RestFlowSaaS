import { ForbiddenException } from '@nestjs/common';
import { TenantScopeContext } from '../common/database/tenant-scope-context';
import type { TenantDatabaseScope } from '../common/database/tenant-transaction';
import { EventStoreService } from './event-store.service';

const scope: TenantDatabaseScope = {
  userId: 'user-a', tenantId: 'tenant-a', shopId: 'shop-a',
  internalShopId: 'shop-uuid-a', membershipId: 'membership-a', role: 'MANAGER',
};

describe('EventStoreService tenant fail-closed boundary', () => {
  const service = new EventStoreService({} as never, {} as never);

  it('rejects an event write when no trusted scope exists', async () => {
    await expect(service.appendEvent({ event_type: 'test_event', idempotency_key: 'k1', payload: { shop_id: 'shop-a' } }))
      .rejects.toThrow(ForbiddenException);
  });

  it('rejects a payload shop that differs from the trusted request scope', async () => {
    await TenantScopeContext.run(async () => {
      TenantScopeContext.set(scope);
      await expect(service.appendEvent({ event_type: 'test_event', idempotency_key: 'k2', payload: { shop_id: 'shop-b' } }))
        .rejects.toThrow(ForbiddenException);
    });
  });
});
