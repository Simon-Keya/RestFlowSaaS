import { BadRequestException } from '@nestjs/common';
import { withTenantDatabaseScope, type TenantDatabaseScope } from './tenant-transaction';

const validScope: TenantDatabaseScope = {
  userId: 'user-1',
  tenantId: 'tenant-1',
  shopId: 'legacy-shop-1',
  internalShopId: 'shop-uuid-1',
  membershipId: 'membership-1',
  role: 'OWNER',
};

describe('withTenantDatabaseScope', () => {
  it('rejects incomplete scope before opening a transaction', async () => {
    const prisma = { $transaction: jest.fn() };
    await expect(
      withTenantDatabaseScope(prisma as never, { ...validScope, internalShopId: '' }, async () => 'ok'),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('sets scope inside the transaction before executing protected work', async () => {
    const events: string[] = [];
    const tx = { $queryRaw: jest.fn(async () => { events.push('scope'); return []; }) };
    const prisma = {
      $transaction: jest.fn(async (callback: (client: typeof tx) => Promise<unknown>) => callback(tx)),
    };
    const result = await withTenantDatabaseScope(prisma as never, validScope, async (client) => {
      expect(client).toBe(tx);
      events.push('work');
      return 'complete';
    });
    expect(result).toBe('complete');
    expect(events).toEqual(['scope', 'work']);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
  });
});
