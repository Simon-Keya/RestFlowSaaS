import { BadRequestException } from '@nestjs/common';
import { TenantScopeContext } from '../../common/database/tenant-scope-context';
import { SyncService } from './sync.service';

describe('SyncService tenant-safe offline acknowledgements', () => {
  const scope = {
    userId: 'user-1', tenantId: 'tenant-1', shopId: 'shop-a',
    internalShopId: 'shop-uuid-a', membershipId: 'membership-1', role: 'POS',
  };

  it('requires a trusted request scope matching the selected shop', async () => {
    const service = new SyncService({ appendEvent: jest.fn() } as never);
    await expect(service.bulkSync([{ module: 'pos', endpoint: '/pos/order', method: 'POST', payload: {}, client_id: 'c1' }], 'user-1', 'shop-a'))
      .rejects.toThrow(BadRequestException);
  });

  it('rejects unsafe endpoints and duplicate client IDs before writing', async () => {
    const appendEvent = jest.fn();
    const service = new SyncService({ appendEvent } as never);
    await TenantScopeContext.run(async () => {
      TenantScopeContext.set(scope);
      await expect(service.bulkSync([
        { module: 'pos', endpoint: 'https://evil.example/pos', method: 'POST', payload: {}, client_id: 'c1' },
      ], 'user-1', 'shop-a')).rejects.toThrow(BadRequestException);
      await expect(service.bulkSync([
        { module: 'pos', endpoint: '/pos/order', method: 'POST', payload: {}, client_id: 'c1' },
        { module: 'pos', endpoint: '/pos/order', method: 'POST', payload: {}, client_id: 'c1' },
      ], 'user-1', 'shop-a')).rejects.toThrow(BadRequestException);
    });
    expect(appendEvent).not.toHaveBeenCalled();
  });

  it('writes only audit acknowledgement events with stable retry payloads', async () => {
    const appendEvent = jest.fn().mockResolvedValue({ id: 'event-1' });
    const service = new SyncService({ appendEvent } as never);
    await TenantScopeContext.run(async () => {
      TenantScopeContext.set(scope);
      const action = { module: 'pos', endpoint: '/pos/order', method: 'POST', payload: { order_id: 'o1' }, client_id: 'client-1' };
      await service.bulkSync([action], 'user-1', 'shop-a');
      await service.bulkSync([action], 'user-1', 'shop-a');
    });
    expect(appendEvent).toHaveBeenCalledTimes(2);
    expect(appendEvent.mock.calls[0][0].event_type).toBe('client_sync_ack');
    expect(appendEvent.mock.calls[0][0].idempotency_key).toBe('sync-pos-client-1');
    expect(appendEvent.mock.calls[0][0].payload).toEqual(appendEvent.mock.calls[1][0].payload);
  });
});
