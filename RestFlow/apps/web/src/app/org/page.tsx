"use client";

import { useEffect, useState } from "react";
import { orgApi } from "@/features/org/org-api";

export default function OrgProfilePage() {
  const [data, setData] = useState<{ id: string; name: string; status: string; membershipRole: string } | null>(null);
  const [name, setName] = useState("");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  useEffect(() => {
    orgApi.tenant().then((t) => {
      setData(t);
      setName(t.name);
    }).catch((e) => setErr(e.message));
  }, []);

  async function save() {
    setMsg("");
    setErr("");
    try {
      const t = await orgApi.updateTenant({ name });
      setData(t);
      setMsg("Saved");
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  if (err && !data) return <p className="text-sm text-danger">{err}</p>;
  if (!data) return <p className="text-sm text-ink-muted">Loading…</p>;

  return (
    <div className="space-y-4">
      <p className="text-sm text-ink-muted">
        Status: <span className="font-medium text-ink">{data.status}</span> · Your role:{" "}
        <span className="font-medium text-ink">{data.membershipRole}</span>
      </p>
      <label className="block text-sm">
        <span className="text-ink-muted">Organisation name</span>
        <input
          className="mt-1 w-full rounded-md border border-border px-3 py-2"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <button
        type="button"
        onClick={save}
        className="rounded-md bg-primary-600 px-4 py-2 text-sm font-medium text-white hover:bg-primary-700"
      >
        Save
      </button>
      {msg && <p className="text-sm text-success">{msg}</p>}
      {err && <p className="text-sm text-danger">{err}</p>}
    </div>
  );
}
