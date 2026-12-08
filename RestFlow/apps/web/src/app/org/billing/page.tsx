"use client";

import { useEffect, useState } from "react";
import { orgApi } from "@/features/org/org-api";

export default function OrgBillingPage() {
  const [data, setData] = useState<{
    status: string;
    plan: { name: string; billingUnit: string };
    stripeConfigured: boolean;
    opsPolicy: string;
    message: string;
  } | null>(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    orgApi.billing().then(setData).catch((e) => setErr(e.message));
  }, []);

  async function portal() {
    const r = await orgApi.portal(window.location.href);
    if (r.url && !r.url.startsWith("/")) window.location.href = r.url;
    else alert(r.message || "Portal not available in sandbox");
  }

  if (err) return <p className="text-sm text-danger">{err}</p>;
  if (!data) return <p className="text-sm text-ink-muted">Loading…</p>;

  return (
    <div className="space-y-4">
      {data.status !== "ACTIVE" && (
        <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          Organisation status is <strong>{data.status}</strong>. Ops policy: {data.opsPolicy}.
        </div>
      )}
      <div className="rounded-lg border border-border p-4">
        <h2 className="font-medium text-ink">{data.plan.name}</h2>
        <p className="text-sm text-ink-muted">Billed per {data.plan.billingUnit}</p>
        <p className="mt-2 text-sm">
          Status: <span className="font-medium">{data.status}</span>
        </p>
        <p className="mt-2 text-xs text-ink-faint">{data.message}</p>
      </div>
      <button
        type="button"
        onClick={portal}
        className="rounded-md border border-border px-4 py-2 text-sm hover:bg-surface-muted"
      >
        Manage payment method
      </button>
    </div>
  );
}
