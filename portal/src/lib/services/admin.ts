import "server-only";
import { z } from "zod";
import { q, one, type Db } from "../db";
import { audit } from "../audit";
import { conflict, forbidden, invalid, notFound, stale } from "../errors";
import { can, type SessionUser } from "../permissions";
import { zText } from "../http";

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
  name: zText(120), kind: z.enum(["onboarding", "offboarding"]), applies_to_types: z.array(z.string().max(60)).max(50).default([]),
  is_active: z.boolean().default(true), config_status: z.enum(["pending_configuration", "confirmed"]).default("pending_configuration"),
});
export const stageInput = z.object({
  stage_key: z.string().trim().regex(/^[a-z0-9_]{2,40}$/, "Use lowercase letters, digits and underscores"),
  name: zText(120), description: z.string().trim().max(1000).nullish().transform((v) => v || null), owner_role: zText(40),
  /** Named owner shown on the step (a person, team or role). Independent of who is permitted to update it. */
  owner_label: z.string().trim().max(120).nullish().transform((v) => v || null), in_cleared: z.boolean().default(false),
  sort: z.number().int().min(0).max(999).default(0), depends_on: z.array(z.string()).default([]),
  due_offset_days: z.number().int().min(0).max(365).nullish().transform((v) => v ?? null),
  required_documents: z.array(z.string().trim().min(1).max(120)).default([]),
  completion_criteria: z.string().trim().max(1000).nullish().transform((v) => v || null), is_active: z.boolean().default(true),
});

export async function listTemplates(db: Db) {
  const templates = await q<{ id: string; name: string; kind: string; applies_to: string[]; applies_to_types: string[]; is_active: boolean; config_status: string; version: number }>(db, "select * from workflow_templates order by kind, name");
  const stages = await q<{ id: string; template_id: string; stage_key: string; name: string; description: string | null; owner_role: string; sort: number; owner_label: string | null; in_cleared: boolean; depends_on: string[]; due_offset_days: number | null; required_documents: string[]; completion_criteria: string | null; is_active: boolean; version: number }>(db, "select * from workflow_template_stages order by sort, name");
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
  const data = templateInput.parse(rest);
  const known = (await q<{ key: string }>(db, "select key from employee_types")).map((t) => t.key);
  const unknown = data.applies_to_types.filter((t) => !known.includes(t));
  if (unknown.length) throw invalid("Unknown employee type.", { applies_to_types: `Unknown: ${unknown.join(", ")}` });
  return save(db, user, "workflow_templates", "workflow", data, id, version);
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
