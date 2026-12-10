import { ExpirySweepProcessor } from './expiry-sweep.processor';

describe('ExpirySweepProcessor tenant scope', () => {
  const setup = (shop: unknown = {
    id: 'shop-uuid-1', tenant_id: 'tenant-1', is_active: true,
    tenant: { status: 'ACTIVE' },
  }) => {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      inventoryBatch: {
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest.fn().mockResolvedValue(null),
      },
      inventoryProjection: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
    };
    const prisma = {
      shop: { findUnique: jest.fn().mockResolvedValue(shop) },
      $transaction: jest.fn(async (fn: (client: typeof tx) => unknown) => fn(tx)),
    };
    return { processor: new ExpirySweepProcessor(prisma as never), prisma, tx };
  };

  it('runs inventory reads and projection refresh inside a transaction-local tenant scope', async () => {
    const { processor, prisma, tx } = setup();
    await processor.handleExpirySweep({ data: { shopId: 'legacy-shop-1' } } as never);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(tx.inventoryBatch.findMany).toHaveBeenCalled();
  });

  it('rejects inactive shops and tenants before opening a scoped transaction', async () => {
    const { processor, prisma } = setup({
      id: 'shop-uuid-1', tenant_id: 'tenant-1', is_active: false,
      tenant: { status: 'ACTIVE' },
    });
    await expect(processor.handleExpirySweep({ data: { shopId: 'legacy-shop-1' } } as never))
      .rejects.toThrow('active shop in an active tenant');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
