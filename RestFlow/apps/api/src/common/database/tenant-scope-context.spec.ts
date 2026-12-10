import { TenantScopeContext } from './tenant-scope-context';
import type { TenantDatabaseScope } from './tenant-transaction';

const scope = (shopId: string): TenantDatabaseScope => ({
  userId: `user-${shopId}`,
  tenantId: `tenant-${shopId}`,
  shopId,
  internalShopId: `internal-${shopId}`,
  membershipId: `membership-${shopId}`,
  role: 'MANAGER',
});

describe('TenantScopeContext', () => {
  it('keeps concurrent asynchronous tenant scopes isolated', async () => {
    const [a, b] = await Promise.all([
      TenantScopeContext.run(async () => {
        TenantScopeContext.set(scope('shop-a'));
        await Promise.resolve();
        return TenantScopeContext.get()?.shopId;
      }),
      TenantScopeContext.run(async () => {
        TenantScopeContext.set(scope('shop-b'));
        await Promise.resolve();
        return TenantScopeContext.get()?.shopId;
      }),
    ]);
    expect(a).toBe('shop-a');
    expect(b).toBe('shop-b');
  });

  it('does not expose a scope outside its request context', () => {
    expect(TenantScopeContext.get()).toBeUndefined();
  });
});
