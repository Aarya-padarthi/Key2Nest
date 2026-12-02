import "server-only";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { q, one, type Db } from "../db";
import { audit } from "../audit";
import { conflict, forbidden, invalid, notFound, stale } from "../errors";
import { ACTIONS, MODULES, TYPE_KEY, can, type SessionUser } from "../permissions";
import { zOptId, zText } from "../http";

/**
 * Users, security profiles and individual permission overrides.
 *
 * Authority is decided by database functions (app_within_authority, app_can_grant,
 * app_user_manageable, app_profile_editable). They are asked here to give clear messages and
 * are enforced again by the table policies and triggers, so a mistake in this file cannot
 * widen anyone's access.
 */
const yes = async (db: Db, sql: string, params: unknown[]) => Boolean((await one<{ ok: boolean }>(db, `select ${sql} as ok`, params))?.ok);
const withinAuthority = (db: Db, profile: string) => yes(db, "app_within_authority($1)", [profile]);

// ───────────────────────── Users ─────────────────────────
export type PortalUser = {
  id: string; employee_id: string | null; employee_code: string | null; email: string; display_name: string; role: string;
  role_name: string; role_active: boolean; status: string; last_login_at: string | null; version: number;
  identity_bound: boolean; manageable: boolean; override_count: number;
};

const USER_SELECT = `select u.id, u.employee_id, e.employee_code, u.email, u.display_name, u.role, r.name as role_name, r.is_active as role_active,
  u.status, u.last_login_at, u.version, (u.google_sub is not null) as identity_bound, app_user_manageable(u.id) as manageable,
  (select count(*)::int from user_permission_overrides o where o.user_id = u.id) as override_count
  from portal_users u join roles r on r.key = u.role left join employees e on e.id = u.employee_id`;

/** Only accounts the caller is allowed to see are returned (database policy). */
export const listUsers = (db: Db) => q<PortalUser>(db, `${USER_SELECT} order by u.display_name`);
export const userForEmployee = (db: Db, employeeId: string) => one<PortalUser>(db, `${USER_SELECT} where u.employee_id = $1`, [employeeId]);

const createInput = z.object({ employee_id: z.uuid(), role: zText(60), status: z.enum(["pending", "active"]).default("pending") });

/**
 * Enables portal access for an employee. Name and email come from the employee record. The
 * account starts as pending unless the administrator explicitly activates it.
 */
export async function createUser(db: Db, user: SessionUser, raw: unknown) {
  if (!can(user, "access.edit")) throw forbidden();
  const i = createInput.parse(raw);
  const e = await one<{ work_email: string; n: string; employment_status: string }>(db,
    "select work_email, first_name || ' ' || last_name as n, employment_status from employees where id = $1 and archived_at is null", [i.employee_id]);
  if (!e) throw invalid("Employee not found.", { employee_id: "Choose an employee you administer." });
  if (e.employment_status === "inactive") throw conflict("Inactive employees cannot be given portal access.");
  const profile = await one<{ is_active: boolean }>(db, "select is_active from roles where key = $1", [i.role]);
  if (!profile || !(await withinAuthority(db, i.role))) throw forbidden("You are not authorised to assign this security profile.");
  if (!profile.is_active) throw conflict("This security profile is inactive and cannot be assigned.");
  const email = e.work_email.toLowerCase();
  const domain = (process.env.K2N_ALLOWED_HD || "key2nesthomeloans.com").toLowerCase();
  if (!email.endsWith("@" + domain)) throw invalid(`Portal accounts must use a @${domain} work email.`, { employee_id: "The employee's work email is not a company address." });
  const row = { id: randomUUID() };
  await db.query("insert into portal_users (id, employee_id, email, display_name, role, status, created_by) values ($1,$2,$3,$4,$5,$6,$7)",
    [row.id, i.employee_id, email, e.n, i.role, i.status, user.id]);
  await audit(db, user, "access.account_created", "portal_user", row.id, `Created portal account ${email} with profile ${i.role} (${i.status})`, { profile: i.role, status: i.status });
  return row;
}

const updateInput = z.object({
  version: z.number().int().positive(),
  role: z.string().trim().max(60).optional(),
  status: z.enum(["pending", "active", "suspended", "deactivated"]).optional(),
});

export async function updateUser(db: Db, user: SessionUser, id: string, raw: unknown) {
  if (!can(user, "access.edit")) throw forbidden();
  const i = updateInput.parse(raw);
  if (id === user.id) throw forbidden("You cannot change your own security profile or account status.");
  const before = await one<{ id: string; email: string; role: string; status: string; version: number }>(db, "select id, email, role, status, version from portal_users where id = $1", [id]);
  if (!before) throw notFound("User");
  if (!(await yes(db, "app_user_manageable($1)", [id]))) throw forbidden("This account is outside your delegated authority.");
  if (before.version !== i.version) throw stale();
  if (i.role && i.role !== before.role) {
    const profile = await one<{ is_active: boolean }>(db, "select is_active from roles where key = $1", [i.role]);
    if (!profile || !(await withinAuthority(db, i.role))) throw forbidden("You are not authorised to assign this security profile.");
    if (!profile.is_active) throw conflict("This security profile is inactive and cannot be assigned.");
  }
  const nextRole = i.role ?? before.role, nextStatus = i.status ?? before.status;
  if (before.status === "active" && (nextStatus !== "active" || nextRole !== before.role)) {
    const last = await one<{ last: boolean }>(db,
      "select (r.full_access and r.is_active and active_full_access_users($1) = 0) as last from roles r where r.key = $2", [id, before.role]);
    if (last?.last) throw conflict("At least one active Super Admin must remain. Assign another Super Admin first.");
  }
  const after = await one<{ role: string; status: string }>(db,
    `update portal_users set role = $3, status = $4, version = version + 1, updated_at = now() where id = $1 and version = $2 returning role, status`,
    [id, i.version, nextRole, nextStatus]);
  if (!after) throw stale();
  if (after.role !== before.role) {
    await audit(db, user, "access.profile_assigned", "portal_user", id, `Security profile of ${before.email} changed: ${before.role} → ${after.role}`, { from: before.role, to: after.role });
  }
  if (after.status !== before.status) {
    await audit(db, user, "access.status_changed", "portal_user", id,
      `Account ${before.email} ${before.status} → ${after.status}${after.status === "active" ? "" : " (sessions revoked)"}`, { from: before.status, to: after.status });
  }
  return after;
}

// ───────────────────────── Individual overrides ─────────────────────────
const overrideInput = z.object({
  module: z.enum(MODULES), action: z.enum(ACTIONS), effect: z.enum(["grant", "deny"]),
  reason: z.string().trim().min(3, "Give a reason").max(300),
});

export async function setOverride(db: Db, user: SessionUser, userId: string, raw: unknown) {
  if (!can(user, "access.edit")) throw forbidden();
  const i = overrideInput.parse(raw);
  if (userId === user.id) throw forbidden("You cannot change your own permissions.");
  const target = await one<{ email: string; full_access: boolean }>(db, "select u.email, r.full_access from portal_users u join roles r on r.key = u.role where u.id = $1", [userId]);
  if (!target) throw notFound("User");
  if (!(await yes(db, "app_user_manageable($1)", [userId]))) throw forbidden("This account is outside your delegated authority.");
  if (target.full_access) throw conflict("Individual overrides do not apply to a Super Admin.");
  if (i.effect === "grant" && !(await yes(db, "app_can_grant($1,$2)", [i.module, i.action]))) {
    throw forbidden("You cannot grant a permission beyond your own delegated authority.");
  }
  await db.query("delete from user_permission_overrides where user_id = $1 and module = $2 and action = $3", [userId, i.module, i.action]);
  await db.query("insert into user_permission_overrides (user_id, module, action, effect, reason, created_by) values ($1,$2,$3,$4,$5,$6)",
    [userId, i.module, i.action, i.effect, i.reason, user.id]);
  await audit(db, user, i.effect === "grant" ? "access.override_grant" : "access.override_deny", "portal_user", userId,
    `${i.effect === "grant" ? "Granted" : "Denied"} ${i.module}.${i.action} individually for ${target.email}`, { permission: `${i.module}.${i.action}`, effect: i.effect, reason: i.reason });
}

export async function removeOverride(db: Db, user: SessionUser, userId: string, raw: unknown) {
  if (!can(user, "access.edit")) throw forbidden();
  const i = overrideInput.pick({ module: true, action: true }).parse(raw);
  if (userId === user.id) throw forbidden("You cannot change your own permissions.");
  const target = await one<{ email: string }>(db, "select email from portal_users where id = $1", [userId]);
  if (!target) throw notFound("User");
  if (!(await yes(db, "app_user_manageable($1)", [userId]))) throw forbidden("This account is outside your delegated authority.");
  const existing = await one<{ effect: string }>(db, "select effect from user_permission_overrides where user_id = $1 and module = $2 and action = $3", [userId, i.module, i.action]);
  if (!existing) throw notFound("Override");
  // Removing a denial only restores what the account's profile already provides, so managing the account is sufficient.
  await db.query("delete from user_permission_overrides where user_id = $1 and module = $2 and action = $3", [userId, i.module, i.action]);
  await audit(db, user, "access.override_removed", "portal_user", userId, `Removed individual ${existing.effect} of ${i.module}.${i.action} for ${target.email}`, { permission: `${i.module}.${i.action}`, effect: existing.effect });
}

/** Effective access of one account: profile, overrides and the resolved permission list. */
export async function effectiveAccess(db: Db, user: SessionUser, userId: string) {
  if (userId !== user.id && !can(user, "access.view")) throw forbidden();
  const u = await one<PortalUser & { full_access: boolean; employee_view_groups: string[]; employee_edit_groups: string[] }>(db,
    `select x.*, r.full_access, r.employee_view_groups, r.employee_edit_groups from (${USER_SELECT}) x join roles r on r.key = x.role where x.id = $1`, [userId]);
  if (!u) throw notFound("User");
  const overrides = await q<{ module: string; action: string; effect: string; reason: string | null; created_at: string; by_name: string | null }>(db,
    `select o.module, o.action, o.effect, o.reason, o.created_at, (select display_name from user_directory d where d.id = o.created_by) as by_name
     from user_permission_overrides o where o.user_id = $1 order by o.module, o.action`, [userId]);
  const eff = await one<{ perms: string[] }>(db, "select effective_permissions($1) as perms", [userId]);
  const history = await q<{ at: string; actor_label: string | null; action: string; summary: string }>(db, "select at, actor_label, action, summary from access_history('portal_user', $1)", [userId]);
  return { user: u, overrides, permissions: eff?.perms ?? [], history };
}

// ───────────────────────── Security profiles ─────────────────────────
export type Profile = {
  key: string; name: string; description: string; sort: number; is_active: boolean; is_system: boolean; full_access: boolean; dashboard: string;
  employee_view_groups: string[]; employee_edit_groups: string[]; manageable_profiles: string[]; version: number;
  permissions: string[]; user_count: number; editable: boolean; assignable: boolean;
};

export async function listProfiles(db: Db): Promise<Profile[]> {
  return q<Profile>(db,
    `select r.key, r.name, r.description, r.sort, r.is_active, r.is_system, r.full_access, r.dashboard, r.employee_view_groups, r.employee_edit_groups,
       r.manageable_profiles, r.version,
       coalesce((select array_agg(p.module || '.' || p.action order by p.module, p.action) from role_permissions p where p.role = r.key), '{}') as permissions,
       (select count(*)::int from portal_users u where u.role = r.key and u.status = 'active') as user_count,
       app_profile_editable(r.key) as editable, (r.is_active and app_within_authority(r.key)) as assignable
     from roles r order by r.is_active desc, r.sort, r.name`);
}

const groups = z.array(z.string().regex(TYPE_KEY)).max(50);
const zDescription = z.union([z.string().trim().max(300), z.null()]).optional().transform((v) => v ?? "");
const profileCreate = z.object({ name: zText(60), description: zDescription, clone_from: zOptId.or(z.string().trim().max(60).nullish().transform((v) => v || null)) });

/** New profiles start inactive with no permissions; a clone copies only what the caller may grant. */
export async function createProfile(db: Db, user: SessionUser, raw: unknown) {
  if (!can(user, "access.manage")) throw forbidden();
  const i = profileCreate.parse(raw);
  const key = "custom_" + i.name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 40);
  if (key === "custom_") throw invalid("Enter a profile name.", { name: "Use letters or digits." });
  if (await one(db, "select 1 from roles where key = $1 or lower(name) = lower($2)", [key, i.name])) throw conflict("A security profile with this name already exists.");
  let source: Profile | undefined;
  if (i.clone_from) {
    source = (await listProfiles(db)).find((p) => p.key === i.clone_from);
    if (!source) throw notFound("Profile to clone");
    if (source.full_access) throw forbidden("A full-access profile cannot be cloned.");
    for (const p of source.permissions) {
      const [m, a] = p.split(".");
      if (!(await yes(db, "app_can_grant($1,$2)", [m, a]))) throw forbidden(`This profile includes ${p}, which is beyond your delegated authority to grant.`);
    }
  }
  const row = await one<{ key: string }>(db,
    `insert into roles (key, name, description, sort, is_active, dashboard, employee_view_groups, employee_edit_groups, created_by)
     values ($1,$2,$3,100,false,$4,$5,$6,$7) returning key`,
    [key, i.name, i.description, source?.dashboard ?? "personal", source?.employee_view_groups ?? [], source?.employee_edit_groups ?? [], user.id]);
  if (!row) throw forbidden();
  for (const p of source?.permissions ?? []) {
    const [m, a] = p.split(".");
    await db.query("insert into role_permissions (role, module, action) values ($1,$2,$3)", [key, m, a]);
  }
  await audit(db, user, "profile.created", "role", key, `Created security profile "${i.name}" (inactive)${source ? `, cloned from ${source.name}` : " with no permissions"}`,
    source ? { cloned_from: source.key, permissions: source.permissions } : null);
  return row;
}

const profileUpdate = z.object({
  version: z.number().int().positive(),
  name: zText(60).optional(),
  description: z.union([z.string().trim().max(300), z.null()]).optional().transform((v) => (v === null ? "" : v)),
  is_active: z.boolean().optional(),
  dashboard: z.enum(["management", "admin", "personal"]).optional(),
  employee_view_groups: groups.optional(),
  employee_edit_groups: groups.optional(),
  manageable_profiles: z.array(z.string().max(60)).max(30).optional(),
});

export async function updateProfile(db: Db, user: SessionUser, key: string, raw: unknown) {
  if (!can(user, "access.manage")) throw forbidden();
  const i = profileUpdate.parse(raw);
  const before = await one<Profile>(db, "select * from roles where key = $1", [key]);
  if (!before) throw notFound("Security profile");
  if (key === user.role) throw forbidden("You cannot change the security profile you belong to.");
  if (!(await yes(db, "app_profile_editable($1)", [key]))) throw forbidden("This security profile is protected or outside your delegated authority.");
  if (before.version !== i.version) throw stale();
  if (i.manageable_profiles !== undefined && !user.full) throw forbidden("Only a Super Admin can delegate profile management.");
  if (i.is_active === true && !before.is_active && !user.full) throw forbidden("A new security profile must be activated by a Super Admin.");
  if (before.is_system && i.is_active === false) throw conflict("The approved system profiles cannot be deactivated.");
  if (i.is_active === false && before.is_active) {
    const n = await one<{ n: number }>(db, "select count(*)::int as n from portal_users where role = $1 and status = 'active'", [key]);
    if (n?.n) throw conflict(`${n.n} active account(s) still use this profile. Reassign them before deactivating it.`);
  }
  const view = i.employee_view_groups ?? before.employee_view_groups;
  const edit = i.employee_edit_groups ?? before.employee_edit_groups;
  const known = (await q<{ key: string }>(db, "select key from employee_types")).map((t) => t.key);
  const unknown = view.filter((g) => !known.includes(g));
  if (unknown.length) throw invalid("Unknown employee type.", { employee_view_groups: `Unknown: ${unknown.join(", ")}` });
  if (edit.some((g) => !view.includes(g))) throw invalid("A profile can only edit employee types it can view.", { employee_edit_groups: "Must be a subset of the viewable groups." });
  if (i.manageable_profiles?.includes(key)) throw invalid("A profile cannot manage itself.", { manageable_profiles: "Remove this profile from the list." });
  const d = { ...i, employee_view_groups: view, employee_edit_groups: edit } as Record<string, unknown>;
  const cols = Object.keys(d).filter((c) => c !== "version" && d[c] !== undefined);
  const after = await one<Record<string, unknown>>(db,
    `update roles set ${cols.map((c, n) => `${c} = $${n + 3}`).join(", ")}, version = version + 1, updated_at = now() where key = $1 and version = $2 returning *`,
    [key, i.version, ...cols.map((c) => d[c])]);
  if (!after) throw forbidden("This change is outside your delegated authority.");
  const changes: Record<string, unknown> = {};
  for (const c of cols) if (JSON.stringify((before as unknown as Record<string, unknown>)[c]) !== JSON.stringify(after[c])) changes[c] = { from: (before as unknown as Record<string, unknown>)[c], to: after[c] };
  if (Object.keys(changes).length) await audit(db, user, "profile.updated", "role", key, `Updated security profile "${after.name}" (${Object.keys(changes).join(", ")})`, changes);
  return { key };
}

const permInput = z.object({ module: z.enum(MODULES), action: z.enum(ACTIONS), granted: z.boolean() });

export async function setProfilePermission(db: Db, user: SessionUser, key: string, raw: unknown) {
  if (!can(user, "access.manage")) throw forbidden();
  const i = permInput.parse(raw);
  const profile = await one<{ name: string; full_access: boolean }>(db, "select name, full_access from roles where key = $1", [key]);
  if (!profile) throw notFound("Security profile");
  if (key === user.role) throw forbidden("You cannot change the permissions of the security profile you belong to.");
  if (!(await yes(db, "app_profile_editable($1)", [key]))) throw forbidden("This security profile is protected or outside your delegated authority.");
  if (profile.full_access) throw conflict("A full-access profile holds every permission; its permissions are protected.");
  if (i.granted && !(await yes(db, "app_can_grant($1,$2)", [i.module, i.action]))) throw forbidden("You cannot grant a permission beyond your own delegated authority.");
  if (i.granted) await db.query("insert into role_permissions (role, module, action) values ($1,$2,$3) on conflict do nothing", [key, i.module, i.action]);
  else await db.query("delete from role_permissions where role = $1 and module = $2 and action = $3", [key, i.module, i.action]);
  await audit(db, user, i.granted ? "profile.permission_granted" : "profile.permission_revoked", "role", key,
    `${i.granted ? "Granted" : "Revoked"} ${i.module}.${i.action} ${i.granted ? "to" : "from"} profile "${profile.name}"`, { permission: `${i.module}.${i.action}` });
}

export const profileHistory = (db: Db, key: string) =>
  q<{ at: string; actor_label: string | null; action: string; summary: string }>(db, "select at, actor_label, action, summary from access_history('role', $1)", [key]);

export const protectedPermissions = async (db: Db) =>
  (await q<{ p: string }>(db, "select module || '.' || action as p from permission_catalog where is_protected")).map((r) => r.p);

// ───────────────────────── Employee types ─────────────────────────
// A classification of employee records. Creating or changing a type never touches anyone's
// security profile or permissions, and a new type is in no profile's record scope until a
// Super Admin adds it there, so it starts visible to Super Admins only.
export type EmployeeType = {
  key: string; name: string; description: string; is_selectable: boolean; is_system: boolean; onboarding_not_required: boolean; suggested_profile: string | null;
  version: number; onboarding_state: "workflow" | "not_required" | "unconfigured"; employees: number; workflows: string[]; training: string[];
};

export const listEmployeeTypes = (db: Db) => q<EmployeeType>(db,
  `select t.key, t.name, t.description, t.is_selectable, t.is_system, t.onboarding_not_required, t.suggested_profile, t.version,
     employee_type_onboarding_state(t.key) as onboarding_state,
     (select count(*)::int from employees e where e.record_group = t.key and e.archived_at is null) as employees,
     coalesce((select array_agg(w.name order by w.name) from workflow_templates w where w.is_active and t.key = any(w.applies_to_types)), '{}') as workflows,
     coalesce((select array_agg(r.name order by r.name) from training_requirements r where r.is_active and r.archived_at is null and t.key = any(r.applies_to_types)), '{}') as training
   from employee_types t order by t.sort, t.name`);

const typeCreate = z.object({ name: zText(60), description: zDescription });
const typeUpdate = z.object({
  version: z.number().int().positive(), name: zText(60).optional(), description: z.union([z.string().trim().max(300), z.null()]).optional().transform((v) => (v === null ? "" : v)),
  is_selectable: z.boolean().optional(), onboarding_not_required: z.boolean().optional(),
  suggested_profile: z.union([z.string().max(60), z.null()]).optional().transform((v) => (v === "" ? null : v)),
});

export async function createEmployeeType(db: Db, user: SessionUser, raw: unknown) {
  if (!can(user, "access.manage")) throw forbidden();
  const i = typeCreate.parse(raw);
  const key = "type_" + i.name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 34);
  if (key === "type_") throw invalid("Enter a type name.", { name: "Use letters or digits." });
  if (await one(db, "select 1 from employee_types where key = $1 or lower(name) = lower($2)", [key, i.name])) throw conflict("An employee type with this name already exists.");
  const row = await one<{ key: string }>(db, "insert into employee_types (key, name, description, created_by) values ($1,$2,$3,$4) returning key", [key, i.name, i.description, user.id]);
  if (!row) throw forbidden();
  await audit(db, user, "employee_type.created", "employee_type", key, `Created employee type "${i.name}" (onboarding unconfigured; in no profile's record scope)`);
  return row;
}

export async function updateEmployeeType(db: Db, user: SessionUser, key: string, raw: unknown) {
  if (!can(user, "access.manage")) throw forbidden();
  const i = typeUpdate.parse(raw);
  const before = await one<Record<string, unknown> & { version: number; name: string }>(db, "select * from employee_types where key = $1", [key]);
  if (!before) throw notFound("Employee type");
  if (before.version !== i.version) throw stale();
  if (i.suggested_profile) {
    const p = await one<{ full_access: boolean }>(db, "select full_access from roles where key = $1", [i.suggested_profile]);
    if (!p) throw invalid("Unknown security profile.", { suggested_profile: "Choose a profile from the list." });
    if (p.full_access) throw forbidden("Super Admin can never be suggested from an employee type. It is always assigned explicitly.");
  }
  const d = i as Record<string, unknown>;
  const cols = Object.keys(d).filter((c) => c !== "version" && d[c] !== undefined);
  if (!cols.length) return { key };
  const after = await one<Record<string, unknown>>(db,
    `update employee_types set ${cols.map((c, n) => `${c} = $${n + 3}`).join(", ")}, version = version + 1, updated_at = now() where key = $1 and version = $2 returning *`,
    [key, i.version, ...cols.map((c) => d[c])]);
  if (!after) throw stale();
  const changes: Record<string, unknown> = {};
  for (const c of cols) if (before[c] !== after[c]) changes[c] = { from: before[c], to: after[c] };
  if (Object.keys(changes).length) await audit(db, user, "employee_type.updated", "employee_type", key, `Updated employee type "${after.name}" (${Object.keys(changes).join(", ")})`, changes);
  return { key };
}
