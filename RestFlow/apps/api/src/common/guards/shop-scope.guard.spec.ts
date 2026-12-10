import { ForbiddenException } from '@nestjs/common';
import { ShopScopeGuard } from './shop-scope.guard';
import { TenantScopeContext } from '../database/tenant-scope-context';

describe('ShopScopeGuard tenant membership enforcement', () => {
  const contextFor = (request: Record<string, unknown>) =>
    ({
      getHandler: () => ({}),
      getClass: () => ({}),
      switchToHttp: () => ({ getRequest: () => request }),
    }) as never;

  it('rejects an ADMIN requesting a shop without an explicit membership grant', async () => {
    const reflector = { getAllAndOverride: jest.fn().mockReturnValue(false) };
    const prisma = { membership: { findFirst: jest.fn().mockResolvedValue(null) } };
    const guard = new ShopScopeGuard(reflector as never, prisma as never);
    const request = {
      user: { id: 'admin-1', role: 'ADMIN', shop_id: 'shop-a' },
      query: { shopId: 'shop-b' },
    };

    await expect(guard.canActivate(contextFor(request))).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('uses the validated membership role and selected branch', async () => {
    const reflector = { getAllAndOverride: jest.fn().mockReturnValue(false) };
    const prisma = {
      membership: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'membership-1',
          tenant_id: 'tenant-1',
          role: 'KITCHEN',
          tenant: { status: 'ACTIVE' },
          shops: [{ shop: { id: 'internal-shop-b', legacy_shop_id: 'shop-b', tenant_id: 'tenant-1', is_active: true } }],
        }),
      },
    };
    const guard = new ShopScopeGuard(reflector as never, prisma as never);
    const request: Record<string, any> = {
      user: { id: 'user-1', role: 'ADMIN', shop_id: 'shop-a' },
      query: {},
      headers: { 'x-shop-id': 'shop-b' },
      body: { payload: { shop_id: 'attacker-shop' } },
    };

    await TenantScopeContext.run(async () => {
      await expect(guard.canActivate(contextFor(request))).resolves.toBe(true);
      expect(TenantScopeContext.get()).toEqual(request.tenantDatabaseScope);
    });
    expect(request.shopId).toBe('shop-b');
    expect(request.tenantId).toBe('tenant-1');
    expect(request.tenantDatabaseScope).toEqual({
      userId: 'user-1', tenantId: 'tenant-1', shopId: 'shop-b',
      internalShopId: 'internal-shop-b', membershipId: 'membership-1', role: 'KITCHEN',
    });
    expect(request.user.role).toBe('KITCHEN');
    expect(request.user.shop_id).toBe('shop-b');
    expect(request.body.shop_id).toBe('shop-b');
    expect(request.body.payload.shop_id).toBe('shop-b');
  });
});
