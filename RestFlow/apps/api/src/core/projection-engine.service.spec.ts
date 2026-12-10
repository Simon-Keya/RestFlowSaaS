import { ProjectionEngineService } from './projection-engine.service';

describe('ProjectionEngineService transaction context isolation', () => {
  it('keeps concurrent async projection operations on their own Prisma clients', async () => {
    const service = new ProjectionEngineService({} as never, {} as never);
    const clientA = { name: 'transaction-a' };
    const clientB = { name: 'transaction-b' };
    const context = (service as any).dbContext;
    const readActive = () => (service as any).activeDb;

    const [resultA, resultB] = await Promise.all([
      context.run(clientA, async () => {
        await Promise.resolve();
        return readActive();
      }),
      context.run(clientB, async () => {
        await Promise.resolve();
        return readActive();
      }),
    ]);

    expect(resultA).toBe(clientA);
    expect(resultB).toBe(clientB);
  });
});
