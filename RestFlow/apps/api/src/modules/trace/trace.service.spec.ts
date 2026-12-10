import { ForbiddenException } from '@nestjs/common';
import { TraceService } from './trace.service';
import { TenantScopeContext } from '../../common/database/tenant-scope-context';

describe('TraceService tenant transaction boundary', () => {
  it('rejects trace reads without trusted shop scope', async () => {
    const service = new TraceService({} as never);
    await expect(service.search({ shopId: 'shop-a', q: 'SKU-1' })).rejects.toThrow(ForbiddenException);
    await expect(service.forItem('SKU-1', 'shop-a')).rejects.toThrow(ForbiddenException);
  });

  it('runs trace search inside a transaction carrying tenant-local settings', async () => {
    const tx = { $queryRaw: jest.fn().mockResolvedValue([]) };
    const prisma = { $transaction: jest.fn(async (work: (client: unknown) => unknown) => work(tx)) };
    const service = new TraceService(prisma as never);
    const scope = {
      userId: '11111111-1111-4111-8111-111111111111', tenantId: 'tenant-a', shopId: 'shop-a',
      internalShopId: '22222222-2222-4222-8222-222222222222',
      membershipId: '33333333-3333-4333-8333-333333333333', role: 'MANAGER',
    };

    await TenantScopeContext.run(async () => {
      TenantScopeContext.set(scope);
      const result = await service.search({ shopId: 'shop-a' });
      expect(result.totalEvents).toBe(0);
    });

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
  });
});
