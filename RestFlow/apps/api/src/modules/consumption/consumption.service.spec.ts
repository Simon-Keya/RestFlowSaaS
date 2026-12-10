import { ForbiddenException } from '@nestjs/common';
import { ConsumptionService } from './consumption.service';

describe('ConsumptionService tenant transaction boundary', () => {
  it('rejects consumption reads without trusted request scope', async () => {
    const service = new ConsumptionService({} as never);
    await expect(service.getSummary('shop-a')).rejects.toThrow(ForbiddenException);
  });
});
