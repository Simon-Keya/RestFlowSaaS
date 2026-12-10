import { ForbiddenException } from '@nestjs/common';
import { BillingService } from './billing.service';
import { TenantScopeContext } from '../../common/database/tenant-scope-context';

describe('BillingService tenant isolation and lifecycle boundaries', () => {
  const config = { get: jest.fn((key: string) => key === 'stripe.secretKey' ? undefined : undefined) };
  const prisma = {
    plan: { findMany: jest.fn().mockResolvedValue([]) },
    tenantSubscription: { findUnique: jest.fn() },
    billingInvoice: { findFirst: jest.fn(), create: jest.fn() },
  };
  const service = new BillingService(prisma as never, config as never);

  it('rejects tenant billing reads without request-local trusted scope', async () => {
    await expect(service.getSubscription('user-1', 'tenant-a')).rejects.toThrow(ForbiddenException);
  });

  it('rejects a selected tenant that differs from the verified scope', async () => {
    await TenantScopeContext.run(async () => {
      TenantScopeContext.set({
        userId: 'user-1', tenantId: 'tenant-a', shopId: 'legacy-a',
        internalShopId: 'shop-uuid-a', membershipId: 'membership-a', role: 'OWNER',
      });
      await expect(service.getSubscription('user-1', 'tenant-b')).rejects.toThrow(ForbiddenException);
    });
  });

  it('requires a system tenant scope for recurring invoice generation', async () => {
    await expect(service.createRecurringInvoice('tenant-a', {
      userId: 'user-1', tenantId: 'tenant-a', shopId: 'legacy-a',
      internalShopId: 'shop-uuid-a', membershipId: 'membership-a', role: 'OWNER',
    })).rejects.toThrow(ForbiddenException);
  });

  it('keeps global plan catalogue reads separate from tenant billing data', async () => {
    await expect(service.listPlans()).resolves.toEqual([]);
    expect(prisma.plan.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.tenantSubscription.findUnique).not.toHaveBeenCalled();
  });
});
