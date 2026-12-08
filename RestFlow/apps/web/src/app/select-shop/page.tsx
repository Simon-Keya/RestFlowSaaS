"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { Store } from "lucide-react";
import { fetchMeContext } from "@/features/org/me-context-api";
import { useShopContextStore } from "@/store/shop-context";
import { routes } from "@/lib/routes";
import { landingSectionFor } from "@/lib/permissions";
import { useAuthStore } from "@/store/auth";

export default function SelectShopPage() {
  const router = useRouter();
  const role = useAuthStore((s) => s.user?.role);
  const { context, status, setContext, setStatus, setActiveShop } = useShopContextStore();

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setStatus("loading");
      try {
        const ctx = await fetchMeContext();
        if (cancelled) return;
        setContext(ctx);
        if (ctx.grantedLegacyShopIds.length === 1) {
          const id = ctx.grantedLegacyShopIds[0]!;
          setActiveShop(id);
          const section = landingSectionFor(role ?? ctx.user.role);
          const dest =
            section === "pos"
              ? routes.pos(id)
              : section === "kitchen"
                ? routes.kitchen(id)
                : routes.dashboard(id);
          router.replace(dest);
        }
      } catch (e) {
        if (!cancelled) setStatus("error", (e as Error).message ?? "Failed to load shops");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [role, router, setActiveShop, setContext, setStatus]);

  function enter(legacyShopId: string) {
    setActiveShop(legacyShopId);
    const section = landingSectionFor(role ?? context?.user.role ?? "ADMIN");
    const dest =
      section === "pos"
        ? routes.pos(legacyShopId)
        : section === "kitchen"
          ? routes.kitchen(legacyShopId)
          : routes.dashboard(legacyShopId);
    router.push(dest);
  }

  if (status === "loading" || status === "idle") {
    return (
      <div className="flex min-h-screen items-center justify-center text-sm text-ink-muted">
        Loading branches…
      </div>
    );
  }

  if (status === "error") {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-2 text-sm">
        <p className="text-danger">Could not load shop access.</p>
        <p className="text-ink-muted">{useShopContextStore.getState().error}</p>
      </div>
    );
  }

  const shops = context?.shops ?? [];
  if (shops.length === 0) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-2 px-4 text-center">
        <Store className="h-8 w-8 text-ink-faint" />
        <h1 className="font-display text-lg font-semibold text-ink">No branch access</h1>
        <p className="max-w-sm text-sm text-ink-muted">
          Your account is not granted to any shop. Ask an organisation admin to add you.
        </p>
      </div>
    );
  }

  return (
    <div className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-6 px-4 py-12">
      <div>
        <h1 className="font-display text-xl font-semibold text-ink">Select a branch</h1>
        <p className="mt-1 text-sm text-ink-muted">Choose which shop to work in.</p>
      </div>
      <ul className="space-y-2">
        {shops.map((s) => (
          <li key={s.legacyShopId}>
            <button
              type="button"
              onClick={() => enter(s.legacyShopId)}
              className="flex w-full items-center gap-3 rounded-lg border border-border bg-surface px-4 py-3 text-left hover:border-primary-300 hover:bg-primary-50"
            >
              <Store className="h-5 w-5 text-primary-600" />
              <span>
                <span className="block text-sm font-medium text-ink">{s.name}</span>
                <span className="text-xs text-ink-muted">ID {s.legacyShopId}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
