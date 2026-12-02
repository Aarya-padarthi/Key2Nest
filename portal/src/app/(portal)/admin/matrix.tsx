"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiFetch, useToast, type ApiError } from "@/components/ui";

/** Module × action permissions of one security profile. Each change is saved and audited immediately; a refused change reverts. */
export function Matrix({ profileKey, profileName, perms, fullAccess, modules, actions, editable, grantable, protectedPerms }: {
  profileKey: string; profileName: string; perms: string[]; fullAccess: boolean; modules: { key: string; label: string }[]; actions: string[];
  editable: boolean; grantable: string[]; protectedPerms: string[];
}) {
  const router = useRouter();
  const toast = useToast();
  const [granted, setGranted] = useState(() => new Set(perms));
  const [busy, setBusy] = useState("");

  async function toggle(module: string, action: string, on: boolean) {
    const key = `${module}.${action}`;
    setBusy(key);
    try {
      await apiFetch(`/api/access/profiles/${profileKey}/permissions`, { method: "POST", body: { module, action, granted: on } });
      setGranted((s) => { const n = new Set(s); if (on) n.add(key); else n.delete(key); return n; });
      toast(`${on ? "Granted" : "Revoked"} ${key} for ${profileName}.`);
      router.refresh();
    } catch (e) {
      toast((e as ApiError).message, "err");
    } finally {
      setBusy("");
    }
  }

  return (
    <section className="stack" style={{ gap: 10 }}>
      <h3>Module and action permissions</h3>
      {fullAccess && <div className="notice info">Full access: this profile holds every permission and is not limited by module or record rules. It remains subject to sign-in, session, validation and audit controls.</div>}
      <div className="card flush"><div className="table-wrap">
        <table className="matrix">
          <thead><tr><th>Module</th>{actions.map((a) => <th key={a}>{a.replace("_", " ")}</th>)}</tr></thead>
          <tbody>
            {modules.map((m) => (
              <tr key={m.key}>
                <td>{m.label}{protectedPerms.includes(`${m.key}.view`) && <span className="badge" style={{ marginLeft: 6 }}>protected</span>}</td>
                {actions.map((a) => {
                  const key = `${m.key}.${a}`;
                  const on = fullAccess || granted.has(key);
                  return <td key={a}><input type="checkbox" aria-label={`${m.label}: ${a} for ${profileName}`} checked={on}
                    disabled={!editable || busy === key || (!on && !grantable.includes(key))} onChange={(e) => toggle(m.key, a, e.target.checked)} /></td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div></div>
      <p className="small muted">Unticked means denied. “View all” (tasks, mortgage, wiki) widens from own/assigned/general records to all records in scope. Protected modules can only be granted by a Super Admin. Document folders also require access to the module that owns the folder.</p>
    </section>
  );
}
