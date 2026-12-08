"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/cn";

const LINKS = [
  { href: "/org", label: "Organisation", exact: true },
  { href: "/org/shops", label: "Shops" },
  { href: "/org/team", label: "Team" },
  { href: "/org/billing", label: "Billing" },
];

export default function OrgLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  return (
    <div className="mx-auto min-h-screen max-w-3xl px-4 py-8">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-xl font-semibold text-ink">Organisation</h1>
        <Link href="/select-shop" className="text-sm text-primary-600 hover:underline">
          Back to shops
        </Link>
      </div>
      <nav className="mb-8 flex gap-1 border-b border-border">
        {LINKS.map((l) => {
          const active = l.exact ? pathname === l.href : pathname.startsWith(l.href);
          return (
            <Link
              key={l.href}
              href={l.href}
              className={cn(
                "px-3 py-2 text-sm font-medium",
                active ? "border-b-2 border-primary-600 text-primary-700" : "text-ink-muted hover:text-ink",
              )}
            >
              {l.label}
            </Link>
          );
        })}
      </nav>
      {children}
    </div>
  );
}
