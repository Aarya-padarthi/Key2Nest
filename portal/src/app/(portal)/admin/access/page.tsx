import Link from "next/link";
import { pageCtx, first, type Search } from "@/lib/page";
import { can, ACTIONS, MODULES, MODULE_LABELS } from "@/lib/permissions";
import { listEmployeeTypes, listProfiles, listUsers, profileHistory, protectedPermissions } from "@/lib/services/access";
import { q } from "@/lib/db";
import { fmt } from "@/lib/format";
import { PageHead, Tabs, Denied } from "@/components/page";
import { ActionButton, Badge, DataTable, FormButton, type FieldDef } from "@/components/ui";
import { Matrix } from "./matrix";

export const metadata = { title: "Users & Security Profiles" };

export default async function Admin({ searchParams }: { searchParams: Search }) {
  const { user, run } = await pageCtx();
  if (!can(user, "access.view")) return <Denied what="user and security profile administration" />;
  const sp = await searchParams;
  const tab = ["profiles", "types"].includes(first(sp.tab) ?? "") ? (first(sp.tab) as "profiles" | "types") : "users";
  const d = await run(async (db) => {
    const profiles = await listProfiles(db);
    const selected = profiles.find((p) => p.key === first(sp.profile)) ?? profiles[0];
    return {
      users: await listUsers(db), profiles, selected, types: await listEmployeeTypes(db),
      history: selected ? await profileHistory(db, selected.key) : [],
      protectedPerms: await protectedPermissions(db),
      grantable: (await q<{ p: string }>(db, "select module || '.' || action as p from permission_catalog where app_can_grant(module, action)")).map((r) => r.p),
      unlinked: await q<{ value: string; label: string }>(db, "select e.id as value, e.first_name || ' ' || e.last_name || ' — ' || e.work_email as label from employees e where e.archived_at is null and e.employment_status <> 'inactive' and not exists (select 1 from portal_users u where u.employee_id = e.id) order by e.last_name"),
    };
  });
  const edit = can(user, "access.edit"), manage = can(user, "access.manage");
  const assignable = d.profiles.filter((p) => p.assignable).map((p) => ({ value: p.key, label: p.name }));
  const s = d.selected;
  const groupOpts = d.types.map((t) => ({ value: t.key, label: t.name }));
  const typeName = (k: string) => d.types.find((t) => t.key === k)?.name ?? k;
  const settingsFields: FieldDef[] = [
    { name: "name", label: "Profile name", required: true }, { name: "description", label: "Description", wide: true },
    { name: "dashboard", label: "Home dashboard", type: "select", required: true, options: [{ value: "personal", label: "Personal workspace" }, { value: "admin", label: "Administration dashboard" }, { value: "management", label: "Management overview" }] },
    { name: "employee_view_groups", label: "Record scope — employee types this profile may VIEW", type: "multi", options: groupOpts, help: "Everyone always sees their own record. Leave empty for own record only." },
    { name: "employee_edit_groups", label: "Record scope — employee types this profile may EDIT", type: "multi", options: groupOpts, help: "Must be a subset of the viewable types." },
    ...(user.full ? [{ name: "manageable_profiles", label: "Delegation — profiles this profile may assign to users", type: "multi" as const, options: d.profiles.filter((p) => !p.full_access && p.key !== s?.key).map((p) => ({ value: p.key, label: p.name })) }] : []),
  ];
  return (
    <>
      <PageHead title="Access" crumbs={[{ label: "Admin", href: "/admin" }]} description="Access is granted per person through one security profile, plus any approved individual permissions or restrictions. A security profile is independent of the employee's designation." />
      <div className="stack">
        <Tabs base="/admin/access" current={tab} tabs={[{ key: "users", label: "Portal users" }, { key: "profiles", label: "Security profiles" }, { key: "types", label: "Employee types" }]} />
        {tab === "users" && <>
          {edit && assignable.length > 0 && <div><FormButton label="Enable portal access" variant="primary" spec={{ title: "Enable portal access for an employee", url: "/api/access/users", success: "Portal account created.",
            intro: "Name and work email come from the employee record. Keep the account pending until identity and profile are approved.",
            fields: [{ name: "employee_id", label: "Employee", type: "select", options: d.unlinked, required: true, wide: true }, { name: "role", label: "Security profile", type: "select", options: assignable, required: true },
              { name: "status", label: "Status", type: "select", required: true, options: [{ value: "pending", label: "Pending approval (no access yet)" }, { value: "active", label: "Active (approved)" }] }] }} initial={{ status: "pending" }} /></div>}
          <DataTable rows={d.users.map((u) => ({ ...u, profile: u.role_name, act: u.manageable ? u.status : "", you: u.id === user.id ? "you" : u.role_active ? "" : "no_active_profile" }))}
            columns={[{ key: "display_name", label: "Name", href: "/employees/{employee_id}#security" }, { key: "email", label: "Email", hideSm: true }, { key: "employee_code", label: "Employee ID", hideSm: true }, { key: "profile", label: "Security profile" }, { key: "status", label: "Status", type: "badge" }, { key: "override_count", label: "Overrides", hideSm: true }, { key: "last_login_at", label: "Last sign-in", type: "datetime", hideSm: true }, { key: "you", label: "", type: "badge" }]}
            searchKeys={["display_name", "email", "profile"]} filters={[{ key: "status", label: "Statuses" }, { key: "profile", label: "Profiles" }]}
            actions={edit ? [
              { label: "Activate", url: "/api/access/users/{id}", method: "PATCH", body: { status: "active" }, withVersion: true, showIf: { key: "act", in: ["pending", "suspended", "deactivated"] }, confirm: "Activate this account? Confirm the person's identity and security profile have been approved.", success: "Account activated." },
              { label: "Suspend", url: "/api/access/users/{id}", method: "PATCH", body: { status: "suspended" }, withVersion: true, showIf: { key: "act", in: ["active"] }, confirm: "Suspend this user? Their sessions end immediately.", success: "User suspended and signed out." },
              { label: "Deactivate", variant: "danger", url: "/api/access/users/{id}", method: "PATCH", body: { status: "deactivated" }, withVersion: true, showIf: { key: "act", in: ["active", "suspended", "pending"] }, confirm: "Deactivate this user? Their sessions end immediately and they can no longer sign in.", success: "User deactivated and signed out." },
            ] : []}
            edit={edit ? { label: "Assign profile", showIf: "manageable", spec: { title: "Assign security profile", fields: [{ name: "role", label: "Security profile", type: "select", options: assignable, required: true, wide: true }], success: "Security profile assigned." }, url: "/api/access/users/{id}" } : undefined} />
          <p className="small muted">You see only the accounts within your record scope. Individual permissions, effective access and history are on each employee&rsquo;s profile under “Portal access &amp; security”.</p>
        </>}
        {tab === "types" && <>
          <div className="spread">
            <p className="muted" style={{ margin: 0, maxWidth: "76ch" }}>An Employee Type classifies an employee record. It is separate from the Designation (job title) and from the Security Profile, and <b>changing it never grants or changes portal permissions</b>. A new type is in no profile&rsquo;s record scope until a Super Admin adds it, and its onboarding is unconfigured until a workflow is assigned or onboarding is marked not required.</p>
            {manage && <FormButton label="New employee type" variant="primary" spec={{ title: "New employee type", url: "/api/access/employee-types", success: "Employee type created. Its onboarding is unconfigured.", fields: [{ name: "name", label: "Type name", required: true }, { name: "description", label: "Description", wide: true }] }} />}
          </div>
          <div className="card flush"><div className="table-wrap"><table>
            <thead><tr><th>Employee Type</th><th>Selectable</th><th>Suggested profile</th><th>Onboarding</th><th>Onboarding workflows</th><th>Training requirements</th><th>Employees</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>{d.types.map((t) => (
              <tr key={t.key}>
                <td><b>{t.name}</b><br /><span className="small muted">{t.description}</span></td>
                <td>{t.is_selectable ? "Yes" : "No"}</td>
                <td>{d.profiles.find((p) => p.key === t.suggested_profile)?.name ?? "—"}</td>
                <td><Badge value={t.onboarding_state === "workflow" ? "configured" : t.onboarding_state} /></td>
                <td className="small">{t.workflows.join("; ") || "—"}</td>
                <td className="small">{t.training.join("; ") || "—"}</td>
                <td>{t.employees}</td>
                <td className="actions">{manage && <FormButton small label="Edit" spec={{ title: `Edit ${t.name}`, url: `/api/access/employee-types/${t.key}`, method: "PATCH", extra: { version: t.version }, success: "Employee type updated.",
                  fields: [{ name: "name", label: "Type name", required: true }, { name: "description", label: "Description", wide: true },
                    { name: "suggested_profile", label: "Suggested security profile", type: "select", wide: true, options: d.profiles.filter((p) => !p.full_access && p.is_active).map((p) => ({ value: p.key, label: p.name })), help: "Only pre-selects the profile when access is enabled. It never grants access, and Super Admin can never be suggested." },
                    { name: "is_selectable", label: "Offer this type when creating or editing employees", type: "checkbox", wide: true },
                    { name: "onboarding_not_required", label: "Onboarding is not required for this type", type: "checkbox", wide: true, help: "an explicit decision; leave unticked while requirements are unconfirmed" }] }} initial={t} />}</td>
              </tr>
            ))}</tbody>
          </table></div></div>
          <p className="small muted">Which workflows and training apply to a type is set under Admin → Workflow configuration. “Unconfigured” means employees of that type are created without onboarding steps and are flagged until this is decided.</p>
        </>}
        {tab === "profiles" && s && <>
          <div className="spread">
            <p className="muted" style={{ margin: 0, maxWidth: "70ch" }}>Four profiles are approved and active. Further profiles can be created here without any code change; they start inactive with no permissions.</p>
            {manage && <div className="row">
              <FormButton label="New profile" variant="primary" spec={{ title: "New security profile", url: "/api/access/profiles", redirect: "/admin/access?tab=profiles&profile={key}", success: "Profile created (inactive, no permissions).", fields: [{ name: "name", label: "Profile name", required: true }, { name: "description", label: "Description", wide: true }] }} />
              {!s.full_access && <FormButton label={`Clone “${s.name}”`} spec={{ title: `Clone ${s.name}`, url: "/api/access/profiles", extra: { clone_from: s.key }, redirect: "/admin/access?tab=profiles&profile={key}", success: "Profile cloned (inactive).", intro: "Copies the permissions and record scopes you are authorised to grant. The clone starts inactive.", fields: [{ name: "name", label: "New profile name", required: true }, { name: "description", label: "Description", wide: true }] }} />}
            </div>}
          </div>
          <div className="grid" id="prof-grid" style={{ gridTemplateColumns: "minmax(0, 290px) minmax(0, 1fr)", alignItems: "start" }}>
            <aside className="card" aria-label="Security profiles">
              <ul className="tree">
                {d.profiles.map((p) => (
                  <li key={p.key}><Link href={`/admin/access?tab=profiles&profile=${p.key}`} aria-current={p.key === s.key ? "true" : undefined}>
                    <span>{p.name}</span><span className="muted small nowrap">{p.is_active ? `${p.user_count} user${p.user_count === 1 ? "" : "s"}` : "inactive"}</span>
                  </Link></li>
                ))}
              </ul>
            </aside>
            <div className="stack">
              <section className="card">
                <div className="spread">
                  <h2>{s.name}</h2>
                  <div className="row">
                    <span className={`badge ${s.is_active ? "ok" : ""}`}>{s.is_active ? "Active" : "Inactive"}</span>
                    {s.is_system && <span className="badge gold">Approved system profile</span>}
                    {s.editable && <FormButton small label="Edit settings & scopes" spec={{ title: `Edit ${s.name}`, url: `/api/access/profiles/${s.key}`, method: "PATCH", extra: { version: s.version }, fields: settingsFields, success: "Profile updated. Changes apply from each user's next request." }} initial={s} />}
                    {s.editable && !s.is_active && user.full && <ActionButton small spec={{ label: "Activate", variant: "primary", method: "PATCH", url: `/api/access/profiles/${s.key}`, body: { version: s.version, is_active: true }, confirm: `Activate “${s.name}”? Only four profiles are approved as active at this stage; activating another is a business decision.`, success: "Profile activated." }} />}
                    {s.editable && s.is_active && !s.is_system && <ActionButton small spec={{ label: "Deactivate", variant: "danger", method: "PATCH", url: `/api/access/profiles/${s.key}`, body: { version: s.version, is_active: false }, confirm: "Deactivate this profile? It can only be deactivated when no active account uses it.", success: "Profile deactivated." }} />}
                  </div>
                </div>
                <p>{s.description}</p>
                <dl className="dl">
                  <dt>Can view employee records</dt><dd>{s.full_access ? "All" : s.employee_view_groups.length ? s.employee_view_groups.map(typeName).join(", ") : "Own record only"}</dd>
                  <dt>Can edit employee records</dt><dd>{s.full_access ? "All" : s.employee_edit_groups.length ? s.employee_edit_groups.map(typeName).join(", ") : "None"}</dd>
                  <dt>May assign profiles</dt><dd>{s.full_access ? "All" : s.manageable_profiles.length ? s.manageable_profiles.map((k) => d.profiles.find((p) => p.key === k)?.name ?? k).join(", ") : "None (custom profiles within own authority only)"}</dd>
                  <dt>Active accounts</dt><dd>{s.user_count}</dd>
                </dl>
                {!s.editable && <div className="notice info" style={{ marginTop: 10 }}>{s.key === user.role ? "You cannot change the security profile you belong to." : s.is_system && !user.full ? "Approved system profiles are protected: only a Super Admin can change them." : "Read-only: this profile is outside your authority."}</div>}
              </section>
              <Matrix key={s.key + s.version} profileKey={s.key} profileName={s.name} perms={s.permissions} fullAccess={s.full_access} modules={MODULES.map((m) => ({ key: m, label: MODULE_LABELS[m] }))} actions={[...ACTIONS]}
                editable={s.editable && !s.full_access} grantable={d.grantable} protectedPerms={d.protectedPerms} />
              <section className="card">
                <h3>Permission history</h3>
                {d.history.length === 0 ? <p className="muted">No recorded changes.</p> : <ul className="list">{d.history.map((h, i) => <li key={i}><span className="small">{h.summary}</span><span className="small muted nowrap">{h.actor_label ?? "system"} · {fmt("datetime", h.at)}</span></li>)}</ul>}
              </section>
            </div>
          </div>
          <style>{`@media (max-width: 860px) { #prof-grid { grid-template-columns: 1fr !important; } }`}</style>
        </>}
      </div>
    </>
  );
}
