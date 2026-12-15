import { BadRequestException } from '@nestjs/common';
import { IdempotencyService } from './idempotency.service';

describe('IdempotencyService tenant scoping', () => {
  const makeService = () => {
    const prisma = {
      event: {
        findUnique: jest.fn().mockResolvedValue(null),
      },
    } as never;
    return { service: new IdempotencyService(prisma), prisma: prisma as { event: { findUnique: jest.Mock } } };
  };

  it('namespaces the key by selected shop', async () => {
    const { service, prisma } = makeService();
    await service.check('same-client-key', 'shop-a');
    expect(prisma.event.findUnique).toHaveBeenCalledWith({
      where: { idempotency_key: 'shop-a:same-client-key' },
      select: { id: true, payload: true, event_type: true },
    });
  });

  it('does not allow a missing shop scope', async () => {
    const { service } = makeService();
    await expect(service.check('key', '')).rejects.toBeInstanceOf(BadRequestException);
  });
});
