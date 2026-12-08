import { ForbiddenException } from '@nestjs/common';
import { of, firstValueFrom, map } from 'rxjs';
import { TenantScopeContext } from './tenant-scope-context';
import { TenantScopeInterceptor } from './tenant-scope.interceptor';

describe('TenantScopeInterceptor', () => {
  const scope = { userId: 'user-1', tenantId: 'tenant-1', shopId: 'shop-1', internalShopId: 'shop-uuid-1', membershipId: 'membership-1', role: 'OWNER' };
  const execution = (tenantDatabaseScope?: typeof scope) => ({
    switchToHttp: () => ({ getRequest: () => ({ tenantDatabaseScope }) }),
  }) as never;

  it('makes the guard-authorized scope available throughout the request observable', async () => {
    const interceptor = new TenantScopeInterceptor();
    const result = await firstValueFrom(interceptor.intercept(execution(scope), {
      handle: () => of(null).pipe(map(() => TenantScopeContext.get())),
    }));
    expect(result).toEqual(scope);
    expect(TenantScopeContext.get()).toBeUndefined();
  });

  it('does not create tenant scope for public or deliberately unscoped routes', async () => {
    const interceptor = new TenantScopeInterceptor();
    const result = await firstValueFrom(interceptor.intercept(execution(), {
      handle: () => of(TenantScopeContext.get() ?? null),
    }));
    expect(result).toBeNull();
  });

  it('rejects incomplete scope objects', () => {
    const interceptor = new TenantScopeInterceptor();
    expect(() => interceptor.intercept(execution({ ...scope, membershipId: '' }), { handle: () => of(true) })).toThrow(ForbiddenException);
  });
});
