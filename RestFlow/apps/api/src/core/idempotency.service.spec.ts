import { ConflictException, ForbiddenException } from '@nestjs/common';
import { TenantScopeContext } from '../common/database/tenant-scope-context';
import type { TenantDatabaseScope } from '../common/database/tenant-transaction';
import { IdempotencyService } from './idempotency.service';

const scope: TenantDatabaseScope = {
  userId: 'user-a', tenantId: 'tenant-a', shopId: 'shop-a',
  internalShopId: 'shop-uuid-a', membershipId: 'membership-a', role: 'MANAGER',
};

describe('IdempotencyService tenant boundary', () => {
  const service = new IdempotencyService({} as never);

  it('rejects checks without trusted tenant scope', async () => {
    await expect(service.check('key', 'shop-a')).rejects.toThrow(ForbiddenException);
  });

  it('rejects cross-shop idempotency access before database access', async () => {
    await TenantScopeContext.run(async () => {
      TenantScopeContext.set(scope);
      await expect(service.enforce('key', {}, 'shop-b')).rejects.toThrow(ConflictException);
    });
  });
});
