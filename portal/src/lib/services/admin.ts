import "server-only";
import { z } from "zod";
import { q, one, type Db } from "../db";
import { audit, diff } from "../audit";
import { conflict, forbidden, invalid, notFound, stale } from "../errors";
import { ACTIONS, MODULES, can, type SessionUser } from "../permissions";
import { zOptId, zText } from "../http";

export type PortalUser = {
  id: string; employee_id: string | null; employee_code: string | null; email: string; display_name: string; role: string;
  role_name: string; status: string; last_login_at: string | null; version: number; identity_bound: boolean;
};

export async function listUsers(db: Db) {
  return q<PortalUser>(db,
    `select u.id, u.employee_id, e.employee_code, u.email, u.display_name, u.role, r.name as role_name, u.status, u.last_login_at, u.version,
       (u.google_sub is not null) as identity_bound
     from portal_users u join roles r on r.key = u.role left join employees e on e.id = u.employee_id order by u.display_name`);
}

export const userCreateInput = z.object({
  employee_id: zOptId,
  email: z.union([z.email(), z.literal("")]).optional(),
  display_name: z.string().trim().max(120).optional(),
  role: zText(40),
  status: z.enum(["pending", "active"]).default("active"),
});

/** Creates the approved portal account. When linked to an employee, name and email come from the employee record. */
export async function createUser(db: Db, user: SessionUser, raw: unknown) {
  if (!can(user, "admin.manage")) throw forbidden();
  const i = userCreateInput.parse(raw);
  let email = i.email?.toLowerCase() ?? "";
  let name = i.display_name ?? "";
  if (i.employee_id) {
    const e = await one<{ work_email: string; n: string; employment_status: string }>(db, "select work_email, first_name || ' ' || last_name as n, employment_status from employees where id = $1 and archived_at is null", [i.employee_id]);
    if (!e) throw invalid("Employee not found.", { employee_id: "Choose an existing employee." });
    if (e.employment_status === "inactive") throw conflict("Inactive employees cannot be given portal access.");
    email = e.work_email.toLowerCase();
    name = e.n;
  }
  if (!email || !name) throw invalid("Choose an employee, or provide an email and name.", { email: "Required when no employee is selected." });
  const domain = (process.env.K2N_ALLOWED_HD || "key2nesthomeloans.com").toLowerCase();
  if (!email.endsWith("@" + domain)) throw invalid(`Portal accounts must use a @${domain} address.`, { email: "Company email required." });
  const row = await one<{ id: string }>(db,
    "insert into portal_users (employee_id, email, display_name, role, status, created_by) values ($1,$2,$3,$4,$5,$6) returning id",
    [i.employee_id, email, name, i.role, i.status, user.id]);
  if (!row) throw forbidden();
  await audit(db, user, "create", "portal_user", row.id, `Created portal user ${email} with role ${i.role} (${i.status})`);
  return row;
}

const userUpdateInput = z.object({
  version: z.number().int().positive(),
  role: z.string().trim().max(40).optional(),
  status: z.enum(["pending", "active", "suspended", "deactivated"]).optional(),
});

export async function updateUser(db: Db, user: SessionUser, id: string, raw: unknown) {
  const i = userUpdateInput.parse(raw);
  // Role changes need admin.manage; activation state changes need admin.edit.
  if (i.role !== undefined && !can(user, "admin.manage")) throw forbidden();
  if (!can(user, "admin.edit") && !can(user, "admin.manage")) throw forbidden();
  if (id === user.id) throw forbidden("You cannot change your own role or account status.");
  const before = await one<{ id: string; email: string; role: string; status: string; version: number }>(db, "select id, email, role, status, version from portal_users where id = $1", [id]);
  if (!before) throw notFound("User");
  if (before.version !== i.version) throw stale();
  if ((i.role === "super_admin" || before.role === "super_admin") && user.role !== "super_admin") throw forbidden("Only a super administrator can change super administrator accounts.");
  if (before.role === "super_admin" && (i.role ?? "super_admin") !== "super_admin" || (before.role === "super_admin" && i.status && i.status !== "active")) {
    const others = await one<{ n: number }>(db, "select count(*)::int as n from portal_users where role = 'super_admin' and status = 'active' and id <> $1", [id]);
    if (!others?.n) throw conflict("At least one active super administrator must remain.");
  }
  const after = await one<{ role: string; status: string }>(db,
    `update portal_users set role = coalesce($3, role), status = coalesce($4, status), version = version + 1, updated_at = now()
     where id = $1 and version = $2 returning role, status`, [id, i.version, i.role ?? null, i.status ?? null]);
  if (!after) throw stale();
  const changes = diff(before, after, ["role", "status"]);
  if (changes) await audit(db, user, "update", "portal_user", id, `Updated portal user ${before.email}${after.status !== before.status ? ` → ${after.status} (sessions ${after.status === "active" ? "unaffected" : "revoked"})` : ""}`, changes);
  return after;
}

export async function permissionMatrix(db: Db) {
  const roles = await q<{ key: string; name: string; description: string }>(db, "select key, name, description from roles order by sort");
  const perms = await q<{ role: string; module: string; action: string }>(db, "select role, module, action from role_permissions");
  return { roles, perms: perms.map((p) => `${p.role}:${p.module}.${p.action}`) };
}

const permInput = z.object({ role: zText(40), module: z.enum(MODULES), action: z.enum(ACTIONS), granted: z.boolean() });

export async function setPermission(db: Db, user: SessionUser, raw: unknown) {
  if (!can(user, "admin.manage") || user.role !== "super_admin") throw forbidden("Only a super administrator can change the permission matrix.");
  const i = permInput.parse(raw);
  if (i.role === user.role) throw forbidden("You cannot change the permissions of your own role.");
  if (i.granted) {
    await db.query("insert into role_permissions (role, module, action) values ($1,$2,$3) on conflict do nothing", [i.role, i.module, i.action]);
  } else {
    await db.query("delete from role_permissions where role = $1 and module = $2 and action = $3", [i.role, i.module, i.action]);
  }
  await audit(db, user, i.granted ? "permission.grant" : "permission.revoke", "role", i.role, `${i.granted ? "Granted" : "Revoked"} ${i.module}.${i.action} ${i.granted ? "to" : "from"} role ${i.role}`);
}

const SETTING_SHAPES: Record<string, z.ZodType> = {
  "session.idle_minutes": z.number().int().min(5).max(240),
  "session.absolute_hours": z.number().int().min(1).max(24),
  "approvals.require_second_person": z.boolean(),
  "tasks.escalation_days": z.number().int().min(0).max(60),
  "compliance.deadline_window_days": z.number().int().min(1).max(365),
  "documents.storage_provider": z.enum(["local_synthetic", "google_drive"]),
  "documents.max_upload_mb": z.number().int().min(1).max(25),
  "mortgage.loan_milestones": z.array(z.string().trim().min(1).max(60)).min(1).max(30),
  "org.departments": z.array(z.string().trim().min(1).max(60)).min(1).max(40),
  "wiki.categories": z.array(z.string().trim().min(1).max(80)).min(1).max(40),
};

export async function listSettings(db: Db) {
  return q<{ key: string; value: unknown; description: string; version: number }>(db, "select key, value, description, version from settings order by key");
}

export async function updateSetting(db: Db, user: SessionUser, key: string, raw: unknown) {
  if (!can(user, "admin.manage")) throw forbidden();
  const shape = SETTING_SHAPES[key];
  if (!shape) throw notFound("Setting");
  const { version, value } = z.object({ version: z.number().int().positive(), value: z.unknown() }).parse(raw);
  const parsed = shape.safeParse(value);
  if (!parsed.success) throw invalid("That value is not valid for this setting.", { value: parsed.error.issues[0]?.message ?? "Invalid value" });
  const before = await one<{ value: unknown; version: number }>(db, "select value, version from settings where key = $1", [key]);
  if (!before) throw notFound("Setting");
  if (before.version !== version) throw stale();
  await db.query("update settings set value = $2, version = version + 1, updated_at = now() where key = $1", [key, JSON.stringify(parsed.data)]);
  await audit(db, user, "update", "setting", key, `Changed setting ${key}`, { from: before.value, to: parsed.data });
}

export async function listIntegrations(db: Db) {
  return q<{ key: string; name: string; purpose: string; status: string; detail: string | null; version: number }>(db, "select * from integrations order by name");
}

/** Only the test notification adapter can be toggled (to rehearse outages). Real connections need separate authorisation. */
export async function setIntegrationStatus(db: Db, user: SessionUser, key: string, raw: unknown) {
  if (!can(user, "admin.manage")) throw forbidden();
  const { status } = z.object({ status: z.enum(["test_adapter", "error"]) }).parse(raw);
  if (key !== "notifications_email") throw conflict("This integration is not connected and cannot be changed from the portal.");
  await db.query("update integrations set status = $2, version = version + 1, updated_at = now() where key = $1", [key, status]);
  await audit(db, user, "update", "integration", key, `Notification adapter set to ${status}`);
}

export async function listOutbox(db: Db) {
  return q<{ id: string; channel: string; recipient: string; subject: string; status: string; attempts: number; last_error: string | null; created_at: string }>(db,
    "select id, channel, recipient, subject, status, attempts, last_error, created_at from outbox order by created_at desc limit 200");
}

export async function listAudit(db: Db, opts: { search?: string; entity?: string; limit?: number } = {}) {
  const params: unknown[] = [];
  const where: string[] = [];
  if (opts.search) { params.push(`%${opts.search}%`); where.push(`(summary ilike $${params.length} or actor_label ilike $${params.length} or action ilike $${params.length})`); }
  if (opts.entity) { params.push(opts.entity); where.push(`entity_type = $${params.length}`); }
  params.push(Math.min(opts.limit ?? 300, 5000));
  return q<{ id: string; at: string; actor_label: string | null; action: string; entity_type: string; entity_id: string | null; summary: string; changes: unknown }>(db,
    `select id::text, at, actor_label, action, entity_type, entity_id, summary, changes from audit_log ${where.length ? "where " + where.join(" and ") : ""} order by at desc, id desc limit $${params.length}`, params);
}

export async function systemHealth(db: Db) {
  const started = Date.now();
  const dbInfo = await one<{ now: string; version: string }>(db, "select now()::text as now, current_setting('server_version') as version");
  const latency = Date.now() - started;
  const migration = await one<{ v: string | null }>(db, "select latest_migration() as v");
  const counts = await one<{ users: number; sessions: number; failed: number }>(db,
    `select (select count(*)::int from portal_users where status = 'active') as users, active_session_count() as sessions,
       (select count(*)::int from outbox where status = 'failed') as failed`);
  return { database: { reachable: Boolean(dbInfo), latency_ms: latency, version: dbInfo?.version }, migration: migration?.v, ...counts };
}

// ── Workflow configuration ──
export const templateInput = z.object({
  name: zText(120), kind: z.enum(["onboarding", "offboarding"]), applies_to: z.array(z.string()).default([]),
  is_active: z.boolean().default(true), config_status: z.enum(["pending_configuration", "confirmed"]).default("pending_configuration"),
});
export const stageInput = z.object({
  stage_key: z.string().trim().regex(/^[a-z0-9_]{2,40}$/, "Use lowercase letters, digits and underscores"),
  name: zText(120), description: z.string().trim().max(1000).nullish().transform((v) => v || null), owner_role: zText(40),
  sort: z.number().int().min(0).max(999).default(0), depends_on: z.array(z.string()).default([]),
  due_offset_days: z.number().int().min(0).max(365).nullish().transform((v) => v ?? null),
  required_documents: z.array(z.string().trim().min(1).max(120)).default([]),
  completion_criteria: z.string().trim().max(1000).nullish().transform((v) => v || null), is_active: z.boolean().default(true),
});

export async function listTemplates(db: Db) {
  const templates = await q<{ id: string; name: string; kind: string; applies_to: string[]; is_active: boolean; config_status: string; version: number }>(db, "select * from workflow_templates order by kind, name");
  const stages = await q<{ id: string; template_id: string; stage_key: string; name: string; description: string | null; owner_role: string; sort: number; depends_on: string[]; due_offset_days: number | null; required_documents: string[]; completion_criteria: string | null; is_active: boolean; version: number }>(db, "select * from workflow_template_stages order by sort, name");
  return templates.map((t) => ({ ...t, stages: stages.filter((s) => s.template_id === t.id) }));
}

async function save(db: Db, user: SessionUser, table: string, label: string, data: Record<string, unknown>, id?: string, version?: number) {
  if (!can(user, "onboarding.manage")) throw forbidden();
  const cols = Object.keys(data);
  const vals = cols.map((c) => data[c]);
  if (!id) {
    const row = await one<{ id: string }>(db, `insert into ${table} (${cols.join(",")}) values (${cols.map((_, i) => `$${i + 1}`).join(",")}) returning id`, vals);
    if (!row) throw forbidden();
    await audit(db, user, "create", table, row.id, `Created ${label} "${data.name}"`);
    return row;
  }
  const row = await one<{ id: string }>(db, `update ${table} set ${cols.map((c, i) => `${c} = $${i + 3}`).join(", ")}, version = version + 1 where id = $1 and version = $2 returning id`, [id, version, ...vals]);
  if (!row) throw stale();
  await audit(db, user, "update", table, id, `Updated ${label} "${data.name}"`, { fields: cols });
  return row;
}

export async function saveTemplate(db: Db, user: SessionUser, raw: unknown, id?: string) {
  const { version, ...rest } = z.object({ version: z.number().int().positive().optional() }).loose().parse(raw);
  return save(db, user, "workflow_templates", "workflow", templateInput.parse(rest), id, version);
}

export async function saveStage(db: Db, user: SessionUser, templateId: string, raw: unknown, id?: string) {
  const { version, ...rest } = z.object({ version: z.number().int().positive().optional() }).loose().parse(raw);
  // The stage key is an identifier: set at creation, never changed afterwards.
  const existing = id ? await one<{ stage_key: string }>(db, "select stage_key from workflow_template_stages where id = $1 and template_id = $2", [id, templateId]) : null;
  if (id && !existing) throw notFound("Workflow stage");
  const data = stageInput.parse({ ...rest, stage_key: existing?.stage_key ?? (rest as Record<string, unknown>).stage_key });
  const keys = (await q<{ stage_key: string }>(db, "select stage_key from workflow_template_stages where template_id = $1", [templateId])).map((k) => k.stage_key);
  const unknown = data.depends_on.filter((d) => !keys.includes(d) || d === data.stage_key);
  if (unknown.length) throw invalid("Dependencies must be other stages in this workflow.", { depends_on: `Unknown stage: ${unknown.join(", ")}` });
  return save(db, user, "workflow_template_stages", "workflow stage", { ...data, template_id: templateId }, id, version);
}
