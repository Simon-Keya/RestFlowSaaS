import { BadRequestException } from '@nestjs/common';
import { FinishedGoodsService } from './finished-goods.service';

const scope = {
  userId: 'user-1', tenantId: 'tenant-1', shopId: 'legacy-shop-1',
  internalShopId: 'shop-uuid-1', membershipId: 'membership-1', role: 'MANAGER',
};

describe('FinishedGoodsService catalogue authorization', () => {
  const setup = () => {
    const tx = {
      $queryRaw: jest.fn(),
      shop: { findFirst: jest.fn().mockResolvedValue({ id: scope.internalShopId }) },
      tenantItem: {
        count: jest.fn().mockResolvedValue(1),
        findUnique: jest.fn().mockResolvedValue({ is_active: true }),
      },
      shopItemConfig: { findUnique: jest.fn().mockResolvedValue({ is_available: true }) },
      item: { findUnique: jest.fn().mockResolvedValue({ item_id: 'FG-1' }) },
    };
    const prisma = { $transaction: jest.fn(async (fn: (client: typeof tx) => unknown) => fn(tx)) };
    const service = new FinishedGoodsService({} as never, {} as never, {} as never, prisma as never);
    return { service, tx };
  };

  it('rejects SKUs not enabled for a catalogue-managed tenant', async () => {
    const { service, tx } = setup();
    tx.tenantItem.findUnique.mockResolvedValue(null);
    await expect((service as any).assertCatalogueItemAllowed(scope, 'FG-1'))
      .rejects.toThrow('not enabled in this tenant catalogue');
  });

  it('rejects a SKU disabled at the selected shop', async () => {
    const { service, tx } = setup();
    tx.shopItemConfig.findUnique.mockResolvedValue({ is_available: false });
    await expect((service as any).assertCatalogueItemAllowed(scope, 'FG-1'))
      .rejects.toThrow('unavailable in this shop');
  });

  it('preserves the documented legacy onboarding path', async () => {
    const { service, tx } = setup();
    tx.tenantItem.count.mockResolvedValue(0);
    await expect((service as any).assertCatalogueItemAllowed(scope, 'LEGACY'))
      .resolves.toBeUndefined();
    expect(tx.tenantItem.findUnique).not.toHaveBeenCalled();
  });

  it('fails closed for a mismatched or inactive shop', async () => {
    const { service, tx } = setup();
    tx.shop.findFirst.mockResolvedValue(null);
    await expect((service as any).assertCatalogueItemAllowed(scope, 'FG-1'))
      .rejects.toThrow(BadRequestException);
    expect(tx.tenantItem.count).not.toHaveBeenCalled();
  });
});
