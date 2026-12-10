import { ForbiddenException } from '@nestjs/common';
import { CostingService } from './costing.service';
import { TenantScopeContext } from '../../common/database/tenant-scope-context';

describe('CostingService tenant transaction boundary', () => {
  it('rejects cost lookup without trusted shop scope', async () => {
    const service = new CostingService({} as never);
    await expect(service.getAvgUnitCost('shop-a', 'SKU-1')).rejects.toThrow(ForbiddenException);
  });

  it('uses tenant-local settings for WAC lookup', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      inventoryProjection: { findUnique: jest.fn().mockResolvedValue(null) },
      event: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const prisma = { $transaction: jest.fn(async (work: (client: unknown) => unknown) => work(tx)) };
    const service = new CostingService(prisma as never);
    const scope = {
      userId: '11111111-1111-4111-8111-111111111111', tenantId: 'tenant-a', shopId: 'shop-a',
      internalShopId: '22222222-2222-4222-8222-222222222222', membershipId: '33333333-3333-4333-8333-333333333333', role: 'MANAGER',
    };
    await TenantScopeContext.run(async () => {
      TenantScopeContext.set(scope);
      const result = await service.getAvgUnitCost('shop-a', 'SKU-1');
      expect(result.costSource).toBe('missing');
    });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
  });
});
