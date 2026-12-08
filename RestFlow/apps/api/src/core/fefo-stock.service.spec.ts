import { BadRequestException } from '@nestjs/common';
import { TenantScopeContext } from '../common/database/tenant-scope-context';
import { FefoStockService } from './fefo-stock.service';

describe('FefoStockService tenant-scoped batch allocation', () => {
  const scope = { userId: 'user-1', tenantId: 'tenant-1', shopId: '1', internalShopId: 'shop-uuid-1', membershipId: 'membership-1', role: 'OWNER' };
  const makeService = (rows: Array<Record<string, unknown>>) => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValueOnce([]).mockResolvedValueOnce(rows),
      inventoryBatch: {
        count: jest.fn().mockResolvedValue(rows.length),
        findMany: jest.fn().mockResolvedValue([]),
        update: jest.fn().mockResolvedValue({}),
        create: jest.fn().mockResolvedValue({ id: 'new-batch', batch_number: 'NEW' }),
      },
      inventoryProjection: {
        findUnique: jest.fn().mockResolvedValue({ available_stock: 7, avg_unit_cost: 10, total_value: 70 }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      inventoryMovement: { create: jest.fn().mockResolvedValue({}) },
    };
    const prisma = { $transaction: jest.fn(async (callback: (client: typeof tx) => unknown) => callback(tx)) };
    const run = <T>(fn: () => Promise<T>) => TenantScopeContext.run(scope, fn);
    return { service: new FefoStockService(prisma as never), prisma, tx, run };
  };

  it('rejects stock access without trusted tenant scope', async () => {
    const { service, prisma } = makeService([]);
    await expect(service.consumeStock('1', 'SUGAR', 1)).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejects a shop that differs from the trusted tenant scope', async () => {
    const { service, prisma, run } = makeService([]);
    await expect(run(() => service.consumeStock('shop-other', 'SUGAR', 1))).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('allocates across FEFO batches and writes one movement per slice in a tenant transaction', async () => {
    const { service, prisma, tx, run } = makeService([
      { id: 'batch-a', batch_number: 'A', qty_remaining: 1, unit_cost: 120, expiry_date: new Date('2026-10-16T00:00:00Z'), received_at: new Date('2026-10-01T00:00:00Z') },
      { id: 'batch-b', batch_number: 'B', qty_remaining: 2, unit_cost: 130, expiry_date: new Date('2026-10-22T00:00:00Z'), received_at: new Date('2026-10-02T00:00:00Z') },
    ]);
    const result = await run(() => service.consumeStock('1', 'SUGAR', 3, { referenceType: 'pos_sale', referenceId: 'sale-1' }));
    expect(result.quantity).toBe(3);
    expect(result.slices.map((slice) => [slice.batchId, slice.quantity])).toEqual([['batch-a', 1], ['batch-b', 2]]);
    expect(tx.inventoryBatch.update).toHaveBeenCalledTimes(2);
    expect(tx.inventoryMovement.create).toHaveBeenCalledTimes(2);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(2); // transaction-local GUCs + locked FEFO selection
  });

  it('rejects insufficient usable stock before changing any batch', async () => {
    const { service, tx, run } = makeService([
      { id: 'batch-a', batch_number: 'A', qty_remaining: 1, unit_cost: 120, expiry_date: null, received_at: new Date('2026-10-01T00:00:00Z') },
    ]);
    await expect(run(() => service.consumeStock('1', 'SUGAR', 2))).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.inventoryBatch.update).not.toHaveBeenCalled();
    expect(tx.inventoryMovement.create).not.toHaveBeenCalled();
  });

  it('uses WAC for valuation while retaining per-batch allocation costs in movements', async () => {
    const { service, tx, run } = makeService([
      { id: 'batch-a', batch_number: 'A', qty_remaining: 2, unit_cost: 120, expiry_date: null, received_at: new Date('2026-10-01T00:00:00Z') },
    ]);
    const result = await run(() => service.consumeStock('1', 'SUGAR', 1, { referenceType: 'pos_sale', referenceId: 'sale-2' }));
    expect(result.unitCostWac).toBe(10);
    expect(result.value).toBe(10);
    expect(tx.inventoryMovement.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ unit_cost: expect.anything(), quantity: -1 }) }));
  });
});
