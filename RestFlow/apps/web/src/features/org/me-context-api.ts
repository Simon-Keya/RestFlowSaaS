import { apiClient } from "@/lib/api/client";
import { toApiError } from "@/lib/api/errors";
import type { MeContext } from "@/store/shop-context";

export async function fetchMeContext(): Promise<MeContext> {
  try {
    const { data } = await apiClient.get<MeContext>("/me/context");
    return data;
  } catch (e) {
    throw toApiError(e);
  }
}
