import { pageCtx, lookups, first, type Search } from "@/lib/page";
import { can, ACTIONS, MODULES, MODULE_LABELS } from "@/lib/permissions";
import { listUsers, permissionMatrix } from "@/lib/services/admin";
import { q } from "@/lib/db";
import { PageHead, Tabs, Denied, Synthetic } from "@/components/page";
import { DataTable, FormButton } from "@/components/ui";
import { Matrix } from "./matrix";

export const metadata = { title: "Users & Roles" };

export default async function Admin({ searchParams }: { searchParams: Search }) {
  const { user, run } = await pageCtx();
  if (!can(user, "admin.view")) return <Denied what="portal administration" />;
  const sp = await searchParams;
  const tab = first(sp.tab) === "permissions" ? "permissions" : "users";
  const d = await run(async (db) => ({
    users: await listUsers(db), matrix: await permissionMatrix(db), l: await lookups(db),
    unlinked: await q<{ value: string; label: string }>(db, "select e.id as value, e.first_name || ' ' || e.last_name || ' — ' || e.work_email as label from employees e where e.archived_at is null and e.employment_status <> 'inactive' and not exists (select 1 from portal_users u where u.employee_id = e.id) order by e.last_name"),
  }));
  const manage = can(user, "admin.manage"), edit = can(user, "admin.edit");
  const roles = d.l.roles.filter((r) => user.role === "super_admin" || r.value !== "super_admin");
  const others = (r: Record<string, unknown>) => r.id !== user.id;
  return (
    <>
      <PageHead title="Users & Roles" description="Portal access is granted per person. A company Google account alone is never enough: there must be an approved, active portal user record." />
      <div className="stack">
        <Synthetic />
        <Tabs base="/admin" current={tab} tabs={[{ key: "users", label: "Portal users" }, { key: "permissions", label: "Role & permission matrix" }]} />
        {tab === "users" && <>
          {manage && <div><FormButton label="Add portal user" variant="primary" spec={{ title: "Add portal user", url: "/api/admin/users", success: "Portal user created.",
            intro: "Choose an employee: their name and work email come from the employee record. Nothing is typed twice.",
            fields: [{ name: "employee_id", label: "Employee", type: "select", options: d.unlinked, required: true, wide: true }, { name: "role", label: "Role", type: "select", options: roles, required: true },
              { name: "status", label: "Initial status", type: "select", required: true, options: [{ value: "active", label: "Active (approved)" }, { value: "pending", label: "Pending approval" }] }] }} initial={{ status: "active", role: "employee" }} /></div>}
          <DataTable rows={d.users.map((u) => ({ ...u, identity: u.identity_bound ? "Google identity bound" : "Not yet signed in with Google", you: u.id === user.id ? "you" : "" }))}
            columns={[{ key: "display_name", label: "Name" }, { key: "email", label: "Email", hideSm: true }, { key: "employee_code", label: "Employee ID", href: "/employees/{employee_id}", hideSm: true }, { key: "role_name", label: "Role" }, { key: "status", label: "Status", type: "badge" }, { key: "last_login_at", label: "Last sign-in", type: "datetime", hideSm: true }, { key: "you", label: "", type: "badge" }]}
            searchKeys={["display_name", "email", "role_name"]} filters={[{ key: "status", label: "Statuses" }, { key: "role_name", label: "Roles" }]}
            actions={[
              ...(edit ? [
                { label: "Activate", url: "/api/admin/users/{id}", method: "PATCH" as const, body: { status: "active" }, withVersion: true, showIf: { key: "status", in: ["pending", "suspended", "deactivated"] }, success: "User activated." },
                { label: "Suspend", url: "/api/admin/users/{id}", method: "PATCH" as const, body: { status: "suspended" }, withVersion: true, showIf: { key: "status", in: ["active"] }, confirm: "Suspend this user? Their sessions end immediately.", success: "User suspended and signed out." },
                { label: "Deactivate", variant: "danger", url: "/api/admin/users/{id}", method: "PATCH" as const, body: { status: "deactivated" }, withVersion: true, showIf: { key: "status", in: ["active", "suspended", "pending"] }, confirm: "Deactivate this user? Their sessions end immediately and they can no longer sign in.", success: "User deactivated and signed out." },
              ] : []),
            ].map((a) => ({ ...a }))}
            edit={manage ? { spec: { title: "Change role", fields: [{ name: "role", label: "Role", type: "select", options: roles, required: true, wide: true, help: "You cannot change your own role." }], success: "Role updated." }, url: "/api/admin/users/{id}" } : undefined} />
          <p className="small muted">{d.users.filter(others).length + 1} accounts. Role and status changes are recorded in the audit log; users cannot change their own role or status.</p>
        </>}
        {tab === "permissions" && <Matrix roles={d.matrix.roles} perms={d.matrix.perms} modules={MODULES.map((m) => ({ key: m, label: MODULE_LABELS[m] }))} actions={[...ACTIONS]} editable={manage && user.role === "super_admin"} ownRole={user.role} />}
      </div>
    </>
  );
}
