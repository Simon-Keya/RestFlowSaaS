"use client";

import { useRouter, usePathname } from "next/navigation";
import { ChevronDown, Store } from "lucide-react";
import { useShopContextStore } from "@/store/shop-context";
import { routes } from "@/lib/routes";
import { cn } from "@/lib/cn";

/**
 * S0: switch among membership-granted shops. Rewrites /shop/{id}/... prefix.
 */
export function ShopSwitcher({ className }: { className?: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const shops = useShopContextStore((s) => s.context?.shops ?? []);
  const active = useShopContextStore((s) => s.activeLegacyShopId);
  const setActiveShop = useShopContextStore((s) => s.setActiveShop);

  if (shops.length <= 1) {
    const only = shops[0];
    return (
      <div
        className={cn(
          "flex items-center gap-1.5 rounded-md border border-border bg-surface-muted px-2.5 py-1 text-xs text-ink-muted",
          className,
        )}
      >
        <Store className="h-3.5 w-3.5" aria-hidden />
        <span>{only?.name ?? `Shop ${active ?? "—"}`}</span>
      </div>
    );
  }

  function onChange(legacyShopId: string) {
    setActiveShop(legacyShopId);
    // Replace /shop/{old}/ with /shop/{new}/
    const nextPath = pathname.replace(/^\/shop\/[^/]+/, `/shop/${legacyShopId}`);
    if (nextPath.startsWith(`/shop/${legacyShopId}`)) {
      router.push(nextPath);
    } else {
      router.push(routes.dashboard(legacyShopId));
    }
  }

  return (
    <label className={cn("relative inline-flex items-center gap-1 text-xs", className)}>
      <Store className="h-3.5 w-3.5 text-ink-muted" aria-hidden />
      <select
        aria-label="Switch shop"
        className="appearance-none rounded-md border border-border bg-surface py-1 pl-2 pr-7 text-xs font-medium text-ink"
        value={active ?? shops[0]?.legacyShopId}
        onChange={(e) => onChange(e.target.value)}
      >
        {shops.map((s) => (
          <option key={s.legacyShopId} value={s.legacyShopId}>
            {s.name} ({s.legacyShopId})
          </option>
        ))}
      </select>
      <ChevronDown className="pointer-events-none absolute right-1.5 h-3.5 w-3.5 text-ink-faint" />
    </label>
  );
}
