import { BadRequestException } from '@nestjs/common';
import { ReceivedService } from './received.service';

const scope = {
  userId: 'user-1', tenantId: 'tenant-1', shopId: 'legacy-shop-1',
  internalShopId: 'shop-uuid-1', membershipId: 'membership-1', role: 'MANAGER',
};

describe('ReceivedService catalogue authorization', () => {
  const setup = () => {
    const tx = {
      $queryRaw: jest.fn(),
      shop: { findFirst: jest.fn().mockResolvedValue({ id: scope.internalShopId }) },
      tenantItem: {
        count: jest.fn().mockResolvedValue(1),
        findUnique: jest.fn().mockResolvedValue({ is_active: true }),
      },
      shopItemConfig: { findUnique: jest.fn().mockResolvedValue({ is_available: true }) },
      item: { findUnique: jest.fn().mockResolvedValue({ item_id: 'SKU-1' }) },
    };
    const prisma = { $transaction: jest.fn(async (fn: (client: typeof tx) => unknown) => fn(tx)) };
    const service = new ReceivedService({} as never, {} as never, prisma as never);
    return { service, tx };
  };

  it('rejects SKUs not enabled for a catalogue-managed tenant', async () => {
    const { service, tx } = setup();
    tx.tenantItem.findUnique.mockResolvedValue(null);
    await expect((service as any).assertCatalogueReceiptAllowed(scope, 'SKU-1'))
      .rejects.toThrow('not enabled in this tenant catalogue');
  });

  it('rejects a SKU disabled at the selected shop', async () => {
    const { service, tx } = setup();
    tx.shopItemConfig.findUnique.mockResolvedValue({ is_available: false });
    await expect((service as any).assertCatalogueReceiptAllowed(scope, 'SKU-1'))
      .rejects.toThrow('unavailable in this shop');
  });

  it('retains legacy onboarding only when no tenant ownership rows exist', async () => {
    const { service, tx } = setup();
    tx.tenantItem.count.mockResolvedValue(0);
    await expect((service as any).assertCatalogueReceiptAllowed(scope, 'LEGACY'))
      .resolves.toBeUndefined();
    expect(tx.tenantItem.findUnique).not.toHaveBeenCalled();
  });

  it('rejects a mismatched or inactive selected shop', async () => {
    const { service, tx } = setup();
    tx.shop.findFirst.mockResolvedValue(null);
    await expect((service as any).assertCatalogueReceiptAllowed(scope, 'SKU-1'))
      .rejects.toThrow(BadRequestException);
    expect(tx.tenantItem.count).not.toHaveBeenCalled();
  });
});
