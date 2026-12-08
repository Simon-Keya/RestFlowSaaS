"use client";

import { useEffect, useState } from "react";
import { orgApi } from "@/features/org/org-api";

type Shop = { id: string; legacy_shop_id: string; name: string; is_active: boolean };

export default function OrgShopsPage() {
  const [shops, setShops] = useState<Shop[]>([]);
  const [name, setName] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  async function load() {
    const r = await orgApi.shops();
    setShops(r.shops);
  }

  useEffect(() => {
    load().catch((e) => setErr(e.message));
  }, []);

  async function create() {
    setBusy(true);
    setErr("");
    try {
      await orgApi.createShop({ name });
      setName("");
      await load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function toggle(s: Shop) {
    await orgApi.updateShop(s.id, { isActive: !s.is_active });
    await load();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-2">
        <input
          className="min-w-[200px] flex-1 rounded-md border border-border px-3 py-2 text-sm"
          placeholder="New branch name"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <button
          type="button"
          disabled={busy || !name.trim()}
          onClick={create}
          className="rounded-md bg-primary-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
        >
          Create shop
        </button>
      </div>
      {err && <p className="text-sm text-danger">{err}</p>}
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="border-b border-border text-ink-muted">
            <th className="py-2">Name</th>
            <th>Legacy ID</th>
            <th>Active</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {shops.map((s) => (
            <tr key={s.id} className="border-b border-border/60">
              <td className="py-2 font-medium">{s.name}</td>
              <td>{s.legacy_shop_id}</td>
              <td>{s.is_active ? "Yes" : "No"}</td>
              <td>
                <button type="button" className="text-primary-600 hover:underline" onClick={() => toggle(s)}>
                  {s.is_active ? "Deactivate" : "Activate"}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
