import { ForbiddenException } from '@nestjs/common';
import { TenantScopeContext } from '../../common/database/tenant-scope-context';
import { InventoryService } from './inventory.service';

const scope = {
  userId: '11111111-1111-4111-8111-111111111111', tenantId: 'tenant-a',
  shopId: 'shop-a', internalShopId: '22222222-2222-4222-8222-222222222222',
  membershipId: '33333333-3333-4333-8333-333333333333', role: 'MANAGER',
};

describe('InventoryService trusted tenant transaction boundary', () => {
  it('rejects shop-scoped reads when no trusted request scope exists', async () => {
    const service = new InventoryService({} as never);
    await expect(service.getSummary('shop-a')).rejects.toThrow(ForbiddenException);
  });

  it('runs the summary read set inside one transaction with tenant-local settings', async () => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      inventoryProjection: { findMany: jest.fn().mockResolvedValue([]) },
      inventoryBatch: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const prisma = { $transaction: jest.fn(async (work: (client: unknown) => unknown) => work(tx)) };
    const service = new InventoryService(prisma as never);

    await TenantScopeContext.run(async () => {
      TenantScopeContext.set(scope);
      const result = await service.getSummary('shop-a');
      expect(result.shopId).toBe('shop-a');
      expect(result.totalItems).toBe(0);
    });

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(tx.inventoryProjection.findMany).toHaveBeenCalledTimes(1);
    expect(tx.inventoryBatch.findMany).toHaveBeenCalledTimes(2);
  });
});
