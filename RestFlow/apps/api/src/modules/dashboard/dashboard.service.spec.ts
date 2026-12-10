import { ForbiddenException } from '@nestjs/common';
import { TenantScopeContext } from '../../common/database/tenant-scope-context';
import { DashboardService } from './dashboard.service';

describe('DashboardService tenant transaction boundary', () => {
  it('rejects tenant dashboard reads without trusted scope', async () => {
    const service = new DashboardService({} as never, {} as never);
    await expect(service.getSummary('shop-a')).rejects.toThrow(ForbiddenException);
  });

  it('establishes tenant-local settings before dashboard queries', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      salesProjection: { findMany: jest.fn().mockResolvedValue([]) },
      inventoryProjection: { count: jest.fn().mockResolvedValue(0), findMany: jest.fn().mockResolvedValue([]) },
      event: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const prisma = { $transaction: jest.fn(async (work: (client: unknown) => unknown) => work(tx)) };
    const consumption = { getSummary: jest.fn().mockResolvedValue({ totalConsumedValue: 0 }) };
    const service = new DashboardService(prisma as never, consumption as never);
    const scope = {
      userId: '11111111-1111-4111-8111-111111111111', tenantId: 'tenant-a', shopId: 'shop-a',
      internalShopId: '22222222-2222-4222-8222-222222222222', membershipId: '33333333-3333-4333-8333-333333333333', role: 'MANAGER',
    };
    await TenantScopeContext.run(async () => {
      TenantScopeContext.set(scope);
      const summary = await service.getSummary('shop-a');
      expect(summary.shopId).toBe('shop-a');
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
  });
});
