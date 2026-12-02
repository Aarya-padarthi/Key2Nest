import type { Db } from "@/lib/db";
import { q } from "@/lib/db";
import { ACTIONS, MODULES, MODULE_LABELS, can, type SessionUser } from "@/lib/permissions";
import { effectiveAccess, listProfiles, userForEmployee } from "@/lib/services/access";
import { fmt } from "@/lib/format";
import { ActionButton, Badge, FormButton, type FieldDef } from "@/components/ui";

/** Security configuration of one employee's portal account, for those permitted to administer it. */
export async function loadSecurity(db: Db, user: SessionUser, employeeId: string) {
  if (!can(user, "access.view")) return null;
  const account = await userForEmployee(db, employeeId);
  const profiles = (await listProfiles(db)).filter((p) => p.assignable).map((p) => ({ value: p.key, label: p.name }));
  const grantable = (await q<{ p: string }>(db, "select module || '.' || action as p from permission_catalog where app_can_grant(module, action)")).map((r) => r.p);
  const suggestion = (await q<{ s: string | null }>(db, "select t.suggested_profile as s from employees e join employee_types t on t.key = e.record_group where e.id = $1", [employeeId]))[0]?.s ?? null;
  // A suggestion only pre-selects the list when the administrator is allowed to assign that profile.
  const suggested = suggestion && profiles.some((p) => p.value === suggestion) ? suggestion : null;
  return { account, profiles, grantable, suggested, access: account ? await effectiveAccess(db, user, account.id) : null };
}

export function SecurityPanel({ s, user, employeeId }: { s: NonNullable<Awaited<ReturnType<typeof loadSecurity>>>; user: SessionUser; employeeId: string }) {
  const edit = can(user, "access.edit");
  const a = s.account;
  const moduleOptions = MODULES.map((m) => ({ value: m, label: MODULE_LABELS[m] }));
  const actionOptions = ACTIONS.map((x) => ({ value: x, label: x.replace("_", " ") }));
  const overrideFields: FieldDef[] = [
    { name: "module", label: "Module", type: "select", options: moduleOptions, required: true },
    { name: "action", label: "Action", type: "select", options: actionOptions, required: true },
    { name: "effect", label: "Effect", type: "select", required: true, options: [{ value: "grant", label: "Grant (additional permission)" }, { value: "deny", label: "Deny (explicit restriction)" }] },
    { name: "reason", label: "Reason", type: "textarea", required: true, help: "Recorded in the permission history. A denial always overrides the profile." },
  ];
  if (!a) {
    return (
      <section className="card" id="security">
        <h2>Portal access &amp; security</h2>
        <p className="muted">This employee has <b>no portal access</b>. Creating an employee never grants access automatically.</p>
        {edit && s.profiles.length > 0 && (
          <FormButton label="Enable portal access" variant="primary" spec={{ title: "Enable portal access", url: "/api/access/users", extra: { employee_id: employeeId }, success: "Portal account created.",
            intro: s.suggested ? "The profile shown is a suggestion based on the Employee Type. Confirm or change it. Leave the account pending until identity and profile have been approved." : "Leave the account pending until identity and profile have been approved.",
            fields: [{ name: "role", label: "Security profile", type: "select", options: s.profiles, required: true },
              { name: "status", label: "Status", type: "select", required: true, options: [{ value: "pending", label: "Pending approval (no access yet)" }, { value: "active", label: "Active (approved)" }] }] }}
            initial={{ status: "pending", role: s.suggested ?? "" }} />
        )}
        {edit && s.profiles.length === 0 && <p className="small muted">You are not authorised to assign a security profile to this employee.</p>}
      </section>
    );
  }
  const acc = s.access!;
  const manage = edit && a.manageable;
  const url = `/api/access/users/${a.id}`;
  const byModule = MODULES.map((m) => ({ m, actions: acc.permissions.filter((p) => p.startsWith(m + ".")).map((p) => p.split(".")[1]) })).filter((x) => x.actions.length);
  return (
    <section className="card" id="security">
      <div className="spread">
        <h2>Portal access &amp; security</h2>
        <div className="row">
          {manage && <FormButton small label="Assign profile" spec={{ title: "Assign security profile", url, method: "PATCH", extra: { version: a.version }, success: "Security profile assigned. It applies from the user's next request.",
            fields: [{ name: "role", label: "Security profile", type: "select", options: s.profiles, required: true, wide: true, help: "Independent of the employee's designation." }] }} initial={{ role: a.role }} />}
          {manage && a.status !== "active" && <ActionButton small spec={{ label: "Activate", variant: "primary", method: "PATCH", url, body: { version: a.version, status: "active" }, confirm: "Activate this account? Confirm the person's identity and security profile have been approved.", success: "Account activated." }} />}
          {manage && a.status === "active" && <ActionButton small spec={{ label: "Suspend", method: "PATCH", url, body: { version: a.version, status: "suspended" }, confirm: "Suspend this account? Their sessions end immediately.", success: "Account suspended and signed out." }} />}
          {manage && a.status !== "deactivated" && <ActionButton small spec={{ label: "Deactivate", variant: "danger", method: "PATCH", url, body: { version: a.version, status: "deactivated" }, confirm: "Deactivate this account? Their sessions end immediately and they can no longer sign in.", success: "Account deactivated and signed out." }} />}
        </div>
      </div>
      <dl className="dl">
        <dt>Account</dt><dd>{a.email} <Badge value={a.status} /></dd>
        <dt>Security profile</dt><dd><b>{a.role_name}</b>{!a.role_active && <> <span className="badge err">Inactive profile — no access</span></>}</dd>
        <dt>Google identity</dt><dd>{a.identity_bound ? "Bound" : "Not yet signed in with Google"}</dd>
        <dt>Last sign-in</dt><dd>{fmt("datetime", a.last_login_at)}</dd>
      </dl>
      {!a.manageable && edit && <div className="notice info" style={{ marginTop: 10 }}>{a.id === user.id ? "You cannot change your own security profile, status or permissions." : "This account is outside your delegated authority."}</div>}

      <div className="spread" style={{ marginTop: 16 }}>
        <h3>Individual permissions &amp; restrictions</h3>
        {manage && !acc.user.full_access && <FormButton small label="Add override" spec={{ title: "Add individual permission or restriction", url: `${url}/overrides`, fields: overrideFields, success: "Override saved. It applies from the user's next request.", submitLabel: "Save override" }} initial={{ effect: "deny" }} />}
      </div>
      {acc.overrides.length === 0 ? <p className="muted">None. Access comes from the security profile only.</p> : (
        <ul className="list">{acc.overrides.map((o) => (
          <li key={o.module + o.action}>
            <span><span className={`badge ${o.effect === "grant" ? "ok" : "err"}`}>{o.effect}</span> {MODULE_LABELS[o.module as keyof typeof MODULE_LABELS] ?? o.module}: {o.action.replace("_", " ")}<br /><span className="small muted">{o.reason} · {o.by_name ?? "—"} · {fmt("datetime", o.created_at)}</span></span>
            {manage && <ActionButton small spec={{ label: "Remove", method: "DELETE", url: `${url}/overrides`, body: { module: o.module, action: o.action }, confirm: "Remove this override?", success: "Override removed." }} />}
          </li>
        ))}</ul>
      )}

      <h3 style={{ marginTop: 16 }}>Effective permissions</h3>
      {acc.user.full_access && a.status === "active" ? <p>Full access (Super Admin): every module and action.</p>
        : byModule.length === 0 ? <p className="muted">No effective permissions{a.status !== "active" ? " — the account is not active" : !a.role_active ? " — the profile is inactive" : ""}.</p> : (
          <dl className="dl">{byModule.map((x) => <span key={x.m} style={{ display: "contents" }}><dt>{MODULE_LABELS[x.m]}</dt><dd>{x.actions.map((v) => v.replace("_", " ")).join(", ")}</dd></span>)}</dl>
        )}
      <p className="small muted">Record scope (employee types): {acc.user.employee_view_groups.length ? `can view ${acc.user.employee_view_groups.join(", ").replace(/_/g, " ")}` : "own employee record only"}{acc.user.employee_edit_groups.length ? `; can edit ${acc.user.employee_edit_groups.join(", ").replace(/_/g, " ")}` : ""}. The employee&rsquo;s own type does not affect these permissions.</p>

      <h3 style={{ marginTop: 16 }}>Permission history</h3>
      {acc.history.length === 0 ? <p className="muted">No recorded changes.</p> : <ul className="list">{acc.history.map((h, i) => <li key={i}><span className="small">{h.summary}</span><span className="small muted nowrap">{h.actor_label ?? "system"} · {fmt("datetime", h.at)}</span></li>)}</ul>}
    </section>
  );
}
