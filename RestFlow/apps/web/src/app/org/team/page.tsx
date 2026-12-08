"use client";

import { useEffect, useState } from "react";
import { orgApi } from "@/features/org/org-api";

type Member = {
  membershipId: string;
  email: string;
  name: string | null;
  role: string;
  isActive: boolean;
  legacyShopIds: string[];
};

export default function OrgTeamPage() {
  const [members, setMembers] = useState<Member[]>([]);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("MANAGER");
  const [err, setErr] = useState("");

  async function load() {
    const r = await orgApi.members();
    setMembers(r.members);
  }

  useEffect(() => {
    load().catch((e) => setErr(e.message));
  }, []);

  async function invite() {
    setErr("");
    try {
      await orgApi.invite({ email, role });
      setEmail("");
      await load();
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  async function suspend(m: Member) {
    await orgApi.patchMember(m.membershipId, { isActive: !m.isActive });
    await load();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-2">
        <input
          className="rounded-md border border-border px-3 py-2 text-sm"
          placeholder="user@email.com (must already exist)"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <select className="rounded-md border border-border px-2 text-sm" value={role} onChange={(e) => setRole(e.target.value)}>
          {["OWNER", "ADMIN", "MANAGER", "KITCHEN", "POS", "VIEWER"].map((r) => (
            <option key={r} value={r}>{r}</option>
          ))}
        </select>
        <button type="button" onClick={invite} className="rounded-md bg-primary-600 px-4 py-2 text-sm text-white">
          Invite / upsert
        </button>
      </div>
      {err && <p className="text-sm text-danger">{err}</p>}
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="border-b border-border text-ink-muted">
            <th className="py-2">Email</th>
            <th>Role</th>
            <th>Shops</th>
            <th>Active</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {members.map((m) => (
            <tr key={m.membershipId} className="border-b border-border/60">
              <td className="py-2">{m.email}</td>
              <td>{m.role}</td>
              <td>{m.legacyShopIds.join(", ") || "—"}</td>
              <td>{m.isActive ? "Yes" : "No"}</td>
              <td>
                <button type="button" className="text-primary-600 hover:underline" onClick={() => suspend(m)}>
                  {m.isActive ? "Suspend" : "Restore"}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
