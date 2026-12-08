import { AuthService } from './auth.service';

describe('AuthService tenant onboarding', () => {
  const user = {
    id: 'user-1',
    email: 'owner@example.com',
    name: 'Workspace Owner',
    role: 'ADMIN',
    shop_id: 'legacy-shop-uuid',
  };

  it('creates an isolated tenant, initial branch, owner membership and shop grant atomically', async () => {
    const tx = {
      user: { create: jest.fn().mockResolvedValue(user) },
      tenant: { create: jest.fn().mockResolvedValue({ id: 'tenant-1' }) },
      shop: { create: jest.fn().mockResolvedValue({ id: 'shop-1' }) },
      membership: { create: jest.fn().mockResolvedValue({ id: 'membership-1' }) },
    };
    const prisma = {
      $transaction: jest.fn(async (callback: (client: typeof tx) => Promise<unknown>) =>
        callback(tx),
      ),
    };
    const usersService = { findByEmail: jest.fn().mockResolvedValue(null) };
    const jwtService = { sign: jest.fn().mockReturnValue('signed-token') };
    const service = new AuthService(
      usersService as never,
      jwtService as never,
      prisma as never,
    );

    const result = await service.register({
      name: 'Workspace Owner',
      email: 'OWNER@example.com',
      password: 'secure-password',
    });

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.user.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ role: 'ADMIN' }),
      }),
    );
    expect(tx.tenant.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'ACTIVE' }),
      }),
    );
    expect(tx.shop.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ name: 'Main Branch', code: 'MAIN' }),
      }),
    );
    expect(tx.membership.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          role: 'OWNER',
          shops: { create: expect.objectContaining({ shop_id: expect.any(String) }) },
        }),
      }),
    );
    expect(result.access_token).toBe('signed-token');
    expect(result.user.shop_id).toBe('legacy-shop-uuid');
    expect(result.user.shop_id).not.toBe('1');
  });
});
