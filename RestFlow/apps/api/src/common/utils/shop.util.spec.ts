import { resolveShopId, userShopId } from './shop.util';

describe('shop identity helpers', () => {
  it('does not invent a default shop for missing identity', () => {
    expect(userShopId(undefined)).toBe('');
    expect(userShopId({})).toBe('');
    expect(resolveShopId(undefined)).toEqual({ shopId: '', allowed: false });
  });

  it('does not let an ADMIN role bypass membership validation', () => {
    expect(resolveShopId({ role: 'ADMIN', shopId: 'shop-a' }, 'shop-b')).toEqual({
      shopId: 'shop-b',
      allowed: false,
    });
  });

  it('allows the explicitly assigned shop', () => {
    expect(resolveShopId({ role: 'POS', shop_id: 'shop-a' }, 'shop-a')).toEqual({
      shopId: 'shop-a',
      allowed: true,
    });
  });
});
