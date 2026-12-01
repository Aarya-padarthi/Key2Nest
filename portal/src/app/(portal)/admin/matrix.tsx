"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiFetch, useToast, type ApiError } from "@/components/ui";

/** Role × module/action matrix. Each change is saved (and audited) immediately; a failed save reverts the box. */
export function Matrix({ roles, perms, modules, actions, editable, ownRole }: {
  roles: { key: string; name: string; description: string }[]; perms: string[]; modules: { key: string; label: string }[]; actions: string[]; editable: boolean; ownRole: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const [role, setRole] = useState(roles[0]?.key ?? "");
  const [granted, setGranted] = useState(() => new Set(perms));
  const [busy, setBusy] = useState("");
  const current = roles.find((r) => r.key === role);
  const locked = !editable || role === ownRole;

  async function toggle(module: string, action: string, on: boolean) {
    const key = `${role}:${module}.${action}`;
    setBusy(key);
    try {
      await apiFetch("/api/admin/permissions", { method: "POST", body: { role, module, action, granted: on } });
      setGranted((s) => { const n = new Set(s); if (on) n.add(key); else n.delete(key); return n; });
      toast(`${on ? "Granted" : "Revoked"} ${module}.${action} for ${current?.name}.`);
      router.refresh();
    } catch (e) {
      toast((e as ApiError).message, "err");
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="stack">
      <div className="notice warn"><b>Assumption — requires validation.</b> This default matrix was drafted for development and must be reviewed by Key2Nest management before production use. Access not ticked here is denied.</div>
      <div className="row">
        <label className="field" style={{ maxWidth: 340 }}><span>Role</span>
          <select value={role} onChange={(e) => setRole(e.target.value)}>{roles.map((r) => <option key={r.key} value={r.key}>{r.name}</option>)}</select>
        </label>
        <span className="muted small" style={{ flex: 1 }}>{current?.description}</span>
      </div>
      {!editable ? <div className="notice info">Read-only: only a super administrator can change permissions.</div> : role === ownRole ? <div className="notice info">You cannot change the permissions of your own role.</div> : null}
      <div className="card flush"><div className="table-wrap">
        <table className="matrix">
          <thead><tr><th>Module</th>{actions.map((a) => <th key={a}>{a.replace("_", " ")}</th>)}</tr></thead>
          <tbody>
            {modules.map((m) => (
              <tr key={m.key}>
                <td>{m.label}</td>
                {actions.map((a) => {
                  const key = `${role}:${m.key}.${a}`;
                  return <td key={a}><input type="checkbox" aria-label={`${m.label}: ${a} for ${current?.name}`} checked={granted.has(key)} disabled={locked || busy === key} onChange={(e) => toggle(m.key, a, e.target.checked)} /></td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div></div>
      <p className="small muted">“View all” applies to tasks and mortgage records: without it, people see only records assigned to them. Folder access in the document centre additionally requires “view” on the module that owns the folder.</p>
    </div>
  );
}
