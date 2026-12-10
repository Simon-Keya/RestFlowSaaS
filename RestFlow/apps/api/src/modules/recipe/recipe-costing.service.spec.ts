import { ForbiddenException } from '@nestjs/common';
import { RecipeCostingService } from './recipe-costing.service';
import { TenantScopeContext } from '../../common/database/tenant-scope-context';

describe('RecipeCostingService tenant transaction boundary', () => {
  it('rejects unit-cost reads without trusted tenant scope', async () => {
    const service = new RecipeCostingService({} as never, {} as never);
    await expect(service.getItemUnitCost('shop-a', 'SKU-1')).rejects.toThrow(ForbiddenException);
  });

  it('keeps unit-cost fallback reads inside a tenant transaction', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      inventoryProjection: { findUnique: jest.fn().mockResolvedValue(null) },
      event: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const prisma = { $transaction: jest.fn(async (work: (client: unknown) => unknown) => work(tx)) };
    const service = new RecipeCostingService(prisma as never, {} as never);
    const scope = {
      userId: '11111111-1111-4111-8111-111111111111', tenantId: 'tenant-a', shopId: 'shop-a',
      internalShopId: '22222222-2222-4222-8222-222222222222',
      membershipId: '33333333-3333-4333-8333-333333333333', role: 'MANAGER',
    };

    await TenantScopeContext.run(async () => {
      TenantScopeContext.set(scope);
      await expect(service.getItemUnitCost('shop-a', 'SKU-1')).resolves.toBe(0);
    });

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(tx.inventoryProjection.findUnique).toHaveBeenCalledTimes(1);
    expect(tx.event.findMany).toHaveBeenCalledTimes(1);
  });
});
