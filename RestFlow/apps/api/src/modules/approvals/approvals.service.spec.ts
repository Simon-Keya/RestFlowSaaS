import { ForbiddenException } from '@nestjs/common';
import { ApprovalsService } from './approvals.service';
import { TenantScopeContext } from '../../common/database/tenant-scope-context';

describe('ApprovalsService tenant database scope', () => {
  const scope = {
    userId: 'user-1',
    tenantId: 'tenant-1',
    shopId: 'legacy-shop-1',
    internalShopId: 'shop-uuid-1',
    membershipId: 'membership-1',
    role: 'MANAGER',
  };

  it('fails closed when no authenticated tenant scope is present', async () => {
    const prisma = { $transaction: jest.fn() };
    const service = new ApprovalsService(prisma as never, {} as never);

    await expect(service.getPending(scope.shopId)).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejects a shop identifier that does not match the authenticated scope', async () => {
    const prisma = { $transaction: jest.fn() };
    const service = new ApprovalsService(prisma as never, {} as never);

    await expect(
      TenantScopeContext.run(scope, () => service.getPending('attacker-shop')),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('sets transaction-local tenant context before querying approval events', async () => {
    const events = [{
      id: 'event-1', event_type: 'WASTE_RECORDED', item_id: 'item-1', quantity: 2,
      total_cost: 10, created_at: new Date('2026-12-10T10:00:00Z'), payload: {},
      actor: { id: 'user-2', name: 'Operator', email: 'operator@example.test' },
    }];
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      event: { findMany: jest.fn().mockResolvedValue(events) },
    };
    const prisma = { $transaction: jest.fn(async (callback: (client: typeof tx) => unknown) => callback(tx)) };
    const service = new ApprovalsService(prisma as never, {} as never);

    const result = await TenantScopeContext.run(scope, () => service.getPending(scope.shopId));

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(tx.event.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ shop_id: scope.shopId }),
    }));
    expect(result).toHaveLength(1);
  });
});
