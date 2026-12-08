import { API_BASE_URL } from '../../lib/constants';
import { getToken } from '../../lib/tokenStorage';
import { useAuthStore } from '../auth/authStore';

export type MobileShop = {
  legacyShopId: string;
  name: string;
  id: string;
};

export type MobileMeContext = {
  shops: MobileShop[];
  grantedLegacyShopIds: string[];
  source: string;
};

export async function fetchMeContext(): Promise<MobileMeContext> {
  const token = await getToken();
  const activeShopId = useAuthStore.getState().activeShopId || useAuthStore.getState().user?.shopId || useAuthStore.getState().user?.shop_id;
  const headers: Record<string, string> = { Authorization: `Bearer ${token}`, Accept: 'application/json' };
  if (activeShopId) headers['X-Shop-ID'] = activeShopId;
  const res = await fetch(`${API_BASE_URL}/me/context`, { headers });
  if (!res.ok) throw new Error(`me/context ${res.status}`);
  const data = await res.json();
  return {
    shops: (data.shops || []).map((s: { legacyShopId?: string; legacy_shop_id?: string; name: string; id: string }) => ({
      id: s.id,
      name: s.name,
      legacyShopId: s.legacyShopId || s.legacy_shop_id,
    })),
    grantedLegacyShopIds: data.grantedLegacyShopIds || [],
    source: data.source,
  };
}
