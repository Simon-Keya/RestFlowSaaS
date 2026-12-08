"use client";

import { useMutation } from "@tanstack/react-query";
import { useRouter, useSearchParams } from "next/navigation";
import { authApi } from "../api";
import type { LoginInput } from "../schema";
import { setAuthToken } from "@/lib/auth/token";
import { sessionUserFromToken } from "@/lib/auth/session";
import { useAuthStore } from "@/store/auth";
import { landingSectionFor } from "@/lib/permissions";
import { routes } from "@/lib/routes";
import { toApiError } from "@/lib/api/errors";
import { fetchMeContext } from "@/features/org/me-context-api";
import { useShopContextStore } from "@/store/shop-context";

/**
 * S0 login: resolve membership shops then route to select-shop or single dashboard.
 * Replace features/auth/hooks/use-login.ts (or use-login.ts) with this implementation.
 */
export function useLogin() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const setUser = useAuthStore((s) => s.setUser);
  const setContext = useShopContextStore((s) => s.setContext);
  const setActiveShop = useShopContextStore((s) => s.setActiveShop);

  return useMutation({
    mutationFn: (input: LoginInput) => authApi.login(input),
    onSuccess: async (response) => {
      setAuthToken(response.access_token);
      const sessionUser = sessionUserFromToken(response.access_token);
      setUser(sessionUser);

      const next = searchParams.get("next");
      if (next?.startsWith("/shop/")) {
        router.replace(next);
        return;
      }

      try {
        const ctx = await fetchMeContext();
        setContext(ctx);
        const ids = ctx.grantedLegacyShopIds;
        if (ids.length === 0) {
          router.replace(routes.selectShop());
          return;
        }
        if (ids.length === 1) {
          const shopId = ids[0]!;
          setActiveShop(shopId);
          const section = landingSectionFor(response.user.role);
          const sectionRoute =
            section === "pos"
              ? routes.pos(shopId)
              : section === "kitchen"
                ? routes.kitchen(shopId)
                : routes.dashboard(shopId);
          router.replace(sectionRoute);
          return;
        }
        router.replace(routes.selectShop());
      } catch {
        // Never invent a default branch when tenant context cannot be loaded.
        router.replace(routes.selectShop());
      }
    },
    onError: (error) => toApiError(error),
  });
}
