import { apiClient } from "@/lib/api/client";
import { toApiError } from "@/lib/api/errors";

async function get<T>(url: string): Promise<T> {
  try {
    const { data } = await apiClient.get<T>(url);
    return data;
  } catch (e) {
    throw toApiError(e);
  }
}
async function mut<T>(method: "post" | "patch" | "put", url: string, body?: unknown): Promise<T> {
  try {
    const { data } = await apiClient.request<T>({ method, url, data: body });
    return data;
  } catch (e) {
    throw toApiError(e);
  }
}

export const orgApi = {
  tenant: () => get<{ id: string; name: string; status: string; membershipRole: string }>("/tenants/current"),
  updateTenant: (body: { name: string }) => mut("patch", "/tenants/current", body),
  shops: () => get<{ tenantId: string; shops: Array<{ id: string; legacy_shop_id: string; name: string; is_active: boolean }> }>("/tenants/current/shops"),
  createShop: (body: { name: string; code?: string }) =>
    mut<{ id: string; legacyShopId: string; name: string }>("post", "/tenants/current/shops", body),
  updateShop: (shopId: string, body: { name?: string; isActive?: boolean }) =>
    mut("patch", `/tenants/current/shops/${shopId}`, body),
  members: () =>
    get<{
      members: Array<{
        membershipId: string;
        email: string;
        name: string | null;
        role: string;
        isActive: boolean;
        shopIds: string[];
        legacyShopIds: string[];
      }>;
    }>("/tenants/current/members"),
  invite: (body: { email: string; role: string; legacyShopIds?: string[] }) =>
    mut("post", "/tenants/current/invites", body),
  patchMember: (id: string, body: { role?: string; isActive?: boolean }) =>
    mut("patch", `/memberships/${id}`, body),
  billing: () =>
    get<{
      status: string;
      plan: { name: string; code: string; billingUnit: string };
      stripeConfigured: boolean;
      opsPolicy: string;
      message: string;
    }>("/tenants/current/billing"),
  portal: (returnUrl: string) => mut<{ url: string; message?: string }>("post", "/tenants/current/billing/portal-session", { returnUrl }),
};
