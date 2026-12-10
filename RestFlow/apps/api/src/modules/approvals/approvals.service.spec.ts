import { ForbiddenException } from '@nestjs/common';
import { TenantScopeContext } from '../../common/database/tenant-scope-context';
import { ApprovalsService } from './approvals.service';

const scope = {
  userId: '11111111-1111-4111-8111-111111111111',
  tenantId: 'tenant-a', shopId: 'shop-a', internalShopId: '22222222-2222-4222-8222-222222222222',
  membershipId: '33333333-3333-4333-8333-333333333333', role: 'MANAGER',
};

describe('ApprovalsService atomic decision writes', () => {
  it('fails closed when no trusted shop scope is present', async () => {
    const service = new ApprovalsService({} as never, {} as never);
    await expect(service.getPending('shop-a')).rejects.toThrow(ForbiddenException);
  });

  it('writes receipt rejection, source decision, and receipt reversal through one event-store operation', async () => {
    const source = {
      id: 'event-1', shop_id: 'shop-a', event_type: 'received', item_id: 'SKU-1',
      quantity: 4, total_cost: 80, approved_by_id: null,
      payload: { shop_id: 'shop-a', quantity: 4, unit_cost: 20, batch_number: 'LOT-1' },
    };
    const tx = { event: { findFirst: jest.fn().mockResolvedValue(source) } };
    const prisma = { $transaction: jest.fn(async (work: (client: unknown) => unknown) => work(tx)) };
    const eventStore = { appendEvent: jest.fn().mockResolvedValue({ id: 'decision-event' }) };
    const service = new ApprovalsService(prisma as never, eventStore as never);

    await TenantScopeContext.run(async () => {
      TenantScopeContext.set(scope);
      const result = await service.reject('event-1', scope.userId, 'shop-a', 'damaged goods');
      expect(result.success).toBe(true);
    });

    expect(eventStore.appendEvent).toHaveBeenCalledTimes(1);
    const decision = eventStore.appendEvent.mock.calls[0][0];
    expect(decision.source_event_update).toMatchObject({
      eventId: 'event-1', shopId: 'shop-a', approvedById: scope.userId,
    });
    expect(decision.related_events).toHaveLength(1);
    expect(decision.related_events[0]).toMatchObject({
      event_type: 'receive_voided', idempotency_key: 'receive-void-event-1', quantity: 4,
      payload: { shop_id: 'shop-a', source_event_id: 'event-1', void_quantity: 4 },
    });
    expect(decision.tenant_scope).toEqual(scope);
  });
});
