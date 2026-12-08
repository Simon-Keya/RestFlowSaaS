/**
 * Shop identity helpers.
 * These helpers never invent a legacy shop ID. Authorization against tenant
 * membership is performed by ShopScopeGuard before a controller is invoked.
 */
export type ShopScopedUser = {
  id?: string;
  role?: string;
  shopId?: string | null;
  shop_id?: string | null;
};

export function userShopId(user?: ShopScopedUser | null): string {
  if (!user) return '';
  const raw = user.shopId ?? user.shop_id;
  return typeof raw === 'string' ? raw.trim() : '';
}

/**
 * Pure fallback resolver for non-guard consumers. It cannot grant cross-shop
 * access based on ADMIN role; callers must separately verify membership.
 */
export function resolveShopId(
  user: ShopScopedUser | null | undefined,
  clientShopId?: string | null,
): { shopId: string; allowed: boolean } {
  const membership = userShopId(user);
  const requested =
    typeof clientShopId === 'string' && clientShopId.trim()
      ? clientShopId.trim()
      : membership;

  if (!membership || !requested) return { shopId: '', allowed: false };
  return { shopId: requested, allowed: requested === membership };
}

/** Pick first present client-supplied shop hint from common query/body shapes. */
export function pickClientShopId(source: {
  query?: Record<string, unknown>;
  body?: Record<string, unknown>;
  params?: Record<string, unknown>;
}): string | undefined {
  const pools = [source.query, source.body, source.params];
  for (const pool of pools) {
    if (!pool) continue;
    for (const key of ['shopId', 'shop_id']) {
      const value = pool[key];
      if (typeof value === 'string' && value.trim()) return value.trim();
    }
  }
  return undefined;
}
