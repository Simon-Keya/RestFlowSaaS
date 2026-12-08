"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";

export type ContextShop = {
  id: string;
  tenantId: string;
  legacyShopId: string;
  name: string;
  isActive: boolean;
};

export type MeContext = {
  user: { id: string; email: string; name: string | null; role: string };
  shops: ContextShop[];
  grantedLegacyShopIds: string[];
  source: "memberships";
};

interface ShopContextState {
  context: MeContext | null;
  activeLegacyShopId: string | null;
  status: "idle" | "loading" | "ready" | "error";
  error: string | null;
  setContext: (ctx: MeContext | null) => void;
  setActiveShop: (legacyShopId: string) => void;
  setStatus: (s: ShopContextState["status"], error?: string | null) => void;
  canAccessShop: (legacyShopId: string) => boolean;
  reset: () => void;
}

export const useShopContextStore = create<ShopContextState>()(
  persist(
    (set, get) => ({
      context: null,
      activeLegacyShopId: null,
      status: "idle",
      error: null,
      setContext: (context) =>
        set({
          context,
          status: context ? "ready" : "idle",
          error: null,
          activeLegacyShopId:
            get().activeLegacyShopId &&
            context?.grantedLegacyShopIds.includes(get().activeLegacyShopId!)
              ? get().activeLegacyShopId
              : context?.grantedLegacyShopIds[0] ?? null,
        }),
      setActiveShop: (legacyShopId) => set({ activeLegacyShopId: legacyShopId }),
      setStatus: (status, error = null) => set({ status, error }),
      canAccessShop: (legacyShopId) => {
        const ids = get().context?.grantedLegacyShopIds;
        if (!ids || ids.length === 0) return true; // pre-load soft
        return ids.includes(legacyShopId);
      },
      reset: () =>
        set({
          context: null,
          activeLegacyShopId: null,
          status: "idle",
          error: null,
        }),
    }),
    {
      name: "restflow-shop-context",
      partialize: (s) => ({ activeLegacyShopId: s.activeLegacyShopId }),
    },
  ),
);
