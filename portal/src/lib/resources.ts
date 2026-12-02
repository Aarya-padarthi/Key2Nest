import "server-only";
import { z } from "zod";
import { q, one, type Db } from "./db";
import { audit, diff } from "./audit";
import { forbidden, notFound, stale } from "./errors";
import { can, type Module, type Perm, type SessionUser } from "./permissions";
import { zDate, zOptId, zOptText, zText, zId } from "./http";

/**
 * Registry of simple record types that share one validated, audited, optimistic-concurrency
 * CRUD path. Row visibility is additionally enforced by the database access policies.
 */
type Resource = {
  table: string;
  module: Module;
  label: string;
  schema: z.ZodObject<z.ZodRawShape>;
  list: string; // SELECT with alias t
  order: string;
  describe: (row: Record<string, unknown>) => string;
  /** Values are not written to the audit trail (only the names of changed fields). */
  redact?: boolean;
  /** `null`: any signed-in user may call list; the database returns only rows they may see. */
  viewPerm: Perm | null;
  archivable?: boolean;
};

const state = z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, "Use a two-letter state code");
const period = z.string().trim().regex(/^\d{4}-\d{2}$/, "Use YYYY-MM");
const LICENCE_STATUS = ["not_started", "pending", "active", "expired", "surrendered", "withdrawn"] as const;
const emp = `(select e.first_name || ' ' || e.last_name from employees e where e.id = t.employee_id) as employee_name,
  (select e.employee_code from employees e where e.id = t.employee_id) as employee_code`;

export const RESOURCES = {
  company_licences: {
    table: "company_licences", module: "compliance", label: "Company licence", viewPerm: "compliance.view", archivable: true,
    schema: z.object({
      state, licence_type: zText(80), licence_number: zOptText(60), status: z.enum(LICENCE_STATUS),
      issued_on: zDate, renewal_due_on: zDate, owner_user_id: zOptId, notes: zOptText(),
    }),
    list: `select t.*, (select display_name from user_directory u where u.id = t.owner_user_id) as owner_name from company_licences t`,
    order: "t.state, t.licence_type",
    describe: (r) => `${r.state} ${r.licence_type}`,
  },
  mlo_licences: {
    table: "mlo_licences", module: "compliance", label: "MLO licence", viewPerm: null, archivable: true,
    schema: z.object({
      employee_id: zId, state, licence_type: zText(80).default("MLO"), licence_number: zOptText(60),
      status: z.enum(LICENCE_STATUS), sponsorship_status: z.enum(["not_requested", "requested", "approved", "removed"]),
      issued_on: zDate, renewal_due_on: zDate, sponsorship_approved_on: zDate, notes: zOptText(),
    }),
    list: `select t.*, ${emp} from mlo_licences t`,
    order: "employee_name, t.state",
    describe: (r) => `${r.state} ${r.licence_type} licence`,
  },
  training_records: {
    table: "training_records", module: "compliance", label: "Training record", viewPerm: null, archivable: true,
    schema: z.object({
      employee_id: zId, name: zText(120), status: z.enum(["required", "in_progress", "completed", "expired", "waived"]),
      due_on: zDate, completed_on: zDate, expires_on: zDate, certificate_document_id: zOptId, notes: zOptText(),
    }),
    list: `select t.*, ${emp} from training_records t`,
    order: "employee_name, t.name",
    describe: (r) => `${r.name}`,
  },
  training_requirements: {
    table: "training_requirements", module: "compliance", label: "Training requirement", viewPerm: "compliance.view", archivable: true,
    schema: z.object({
      name: zText(120), applies_to_types: z.array(z.string().max(60)).max(50).default([]), is_active: z.boolean().default(true),
      config_status: z.enum(["pending_configuration", "confirmed"]).default("pending_configuration"),
    }),
    list: `select t.* from training_requirements t`,
    order: "t.name",
    describe: (r) => `${r.name}`,
  },
  compliance_exceptions: {
    table: "compliance_exceptions", module: "compliance", label: "Compliance exception", viewPerm: "compliance.view", archivable: true,
    schema: z.object({
      title: zText(160), description: zOptText(), severity: z.enum(["low", "medium", "high"]),
      status: z.enum(["open", "in_progress", "resolved"]), owner_user_id: zOptId, related_employee_id: zOptId, due_on: zDate,
    }),
    list: `select t.*, (select display_name from user_directory u where u.id = t.owner_user_id) as owner_name,
      (select e.first_name || ' ' || e.last_name from employees e where e.id = t.related_employee_id) as employee_name from compliance_exceptions t`,
    order: "t.status, t.due_on nulls last",
    describe: (r) => `${r.title}`,
  },
  lenders: {
    table: "lenders", module: "mortgage", label: "Lender", viewPerm: "mortgage.view", archivable: true,
    schema: z.object({
      name: zText(120), channel: z.enum(["wholesale", "correspondent", "warehouse"]),
      status: z.enum(["prospect", "active", "inactive"]), reference_notes: zOptText(),
    }),
    list: `select t.* from lenders t`,
    order: "t.name",
    describe: (r) => `${r.name}`,
  },
  leads: {
    table: "leads", module: "mortgage", label: "Lead", viewPerm: "mortgage.view", archivable: true,
    schema: z.object({
      contact_label: zText(80), source: zOptText(80), status: z.enum(["new", "contacted", "qualified", "closed_lost"]),
      assigned_mlo_id: zOptId, arive_ref: zOptText(60), notes: zOptText(),
    }),
    list: `select t.*, (select e.first_name || ' ' || e.last_name from employees e where e.id = t.assigned_mlo_id) as mlo_name,
      (select l.loan_code from loans l where l.lead_id = t.id) as loan_code from leads t`,
    order: "t.created_at desc",
    describe: (r) => `${r.lead_code}`,
  },
  loans: {
    table: "loans", module: "mortgage", label: "Loan", viewPerm: "mortgage.view", archivable: true,
    schema: z.object({
      assigned_mlo_id: zOptId, processor_id: zOptId, lender_id: zOptId, channel: z.enum(["wholesale", "correspondent"]),
      milestone: zText(60), funding_status: z.enum(["not_funded", "scheduled", "funded", "cancelled"]),
      arive_ref: zOptText(60), notes: zOptText(),
    }),
    list: `select t.*, (select e.first_name || ' ' || e.last_name from employees e where e.id = t.assigned_mlo_id) as mlo_name,
      (select e.first_name || ' ' || e.last_name from employees e where e.id = t.processor_id) as processor_name,
      (select l.name from lenders l where l.id = t.lender_id) as lender_name,
      ld.lead_code, ld.contact_label from loans t left join leads ld on ld.id = t.lead_id`,
    order: "t.created_at desc",
    describe: (r) => `${r.loan_code}`,
  },
  compensation_records: {
    table: "compensation_records", module: "finance", label: "Compensation record", viewPerm: "finance.view_all", archivable: true, redact: true,
    schema: z.object({
      employee_id: zId, loan_id: zOptId, record_type: z.enum(["mlo_compensation", "incentive", "processing_fee"]), period,
      amount_cents: z.number().int().min(0).max(1_000_000_000), payment_status: z.enum(["pending", "approved", "paid", "on_hold"]), notes: zOptText(),
    }),
    list: `select t.*, ${emp}, (select l.loan_code from loans l where l.id = t.loan_id) as loan_code from compensation_records t`,
    order: "t.period desc, employee_name",
    describe: (r) => `${r.record_type} ${r.period}`,
  },
  reconciliation_items: {
    table: "reconciliation_items", module: "finance", label: "Reconciliation item", viewPerm: "finance.view", archivable: true,
    schema: z.object({
      recon_type: z.enum(["wire", "mcr", "accounting"]), period: z.string().trim().regex(/^\d{4}-(\d{2}|Q[1-4])$/, "Use YYYY-MM or YYYY-Q1"),
      status: z.enum(["open", "in_progress", "reconciled", "exception"]), document_id: zOptId, notes: zOptText(),
    }),
    list: `select t.*, (select d.title from documents d where d.id = t.document_id) as document_title from reconciliation_items t`,
    order: "t.period desc, t.recon_type",
    describe: (r) => `${r.recon_type} ${r.period}`,
  },
  devices: {
    table: "devices", module: "security", label: "Device", viewPerm: "security.view", archivable: true,
    schema: z.object({
      asset_tag: zText(40), device_type: z.enum(["laptop", "desktop", "phone", "tablet", "other"]), platform: zOptText(60),
      assigned_employee_id: zOptId, status: z.enum(["in_stock", "in_use", "retired", "lost"]),
      management_status: z.enum(["not_verified", "enrolled", "not_enrolled"]), notes: zOptText(),
    }),
    list: `select t.*, (select e.first_name || ' ' || e.last_name from employees e where e.id = t.assigned_employee_id) as employee_name from devices t`,
    order: "t.asset_tag",
    describe: (r) => `${r.asset_tag}`,
  },
  security_exceptions: {
    table: "security_exceptions", module: "security", label: "Security exception", viewPerm: "security.view", archivable: true,
    schema: z.object({
      title: zText(160), description: zOptText(), severity: z.enum(["low", "medium", "high"]),
      status: z.enum(["open", "accepted", "remediated"]), owner_user_id: zOptId, review_on: zDate,
    }),
    list: `select t.*, (select display_name from user_directory u where u.id = t.owner_user_id) as owner_name from security_exceptions t`,
    order: "t.status, t.created_at desc",
    describe: (r) => `${r.title}`,
  },
  backup_records: {
    table: "backup_records", module: "security", label: "Backup record", viewPerm: "security.view", archivable: true,
    schema: z.object({
      system_name: zText(120), backup_type: z.enum(["backup", "restore_test"]), performed_on: z.iso.date(),
      result: z.enum(["success", "failed", "partial"]), verified_by_user_id: zOptId, notes: zOptText(),
    }),
    list: `select t.*, (select display_name from user_directory u where u.id = t.verified_by_user_id) as verified_by_name from backup_records t`,
    order: "t.performed_on desc",
    describe: (r) => `${r.system_name} ${r.backup_type}`,
  },
  system_access: {
    table: "employee_system_access", module: "employees", label: "System access", viewPerm: null, archivable: true,
    schema: z.object({
      employee_id: zId, system_name: zText(120), access_type: z.enum(["system", "lender"]),
      status: z.enum(["requested", "granted", "revoked"]), granted_on: zDate, notes: zOptText(),
    }),
    list: `select t.*, ${emp} from employee_system_access t`,
    order: "t.system_name",
    describe: (r) => `${r.system_name} access`,
  },
} satisfies Record<string, Resource>;

export type ResourceKey = keyof typeof RESOURCES;
export function resource(key: string): Resource {
  const r = (RESOURCES as Record<string, Resource>)[key];
  if (!r) throw notFound("Resource");
  return r;
}

type Row = Record<string, unknown> & { id: string; version: number };

export async function listResource(db: Db, key: ResourceKey, where = "", params: unknown[] = []): Promise<Row[]> {
  const r = resource(key);
  return q<Row>(db, `select * from (${r.list} where t.archived_at is null ${where}) t order by ${r.order.replaceAll("t.", "")}`, params);
}

// Write permissions for system access follow employees.edit; everything else follows module.create/edit/archive.
function writePerm(r: Resource, action: "create" | "edit" | "archive"): Perm {
  return (r.table === "employee_system_access" ? "employees.edit" : `${r.module}.${action}`) as Perm;
}

export async function createResource(db: Db, user: SessionUser, key: string, input: unknown): Promise<Row> {
  const r = resource(key);
  if (!can(user, writePerm(r, "create"))) throw forbidden();
  const data = r.schema.parse(input) as Record<string, unknown>;
  const cols = Object.keys(data);
  const row = await one<Row>(
    db,
    `insert into ${r.table} (${cols.join(",")}) values (${cols.map((_, i) => `$${i + 1}`).join(",")}) returning *`,
    cols.map((c) => data[c]),
  );
  if (!row) throw forbidden();
  await audit(db, user, "create", r.table, row.id, `Created ${r.label.toLowerCase()} ${r.describe(row)}`, r.redact ? null : diff({}, row, cols));
  return row;
}

export async function updateResource(db: Db, user: SessionUser, key: string, id: string, input: unknown): Promise<Row> {
  const r = resource(key);
  if (!can(user, writePerm(r, "edit"))) throw forbidden();
  const { version, ...rest } = z.object({ version: z.number().int().positive() }).loose().parse(input);
  const data = r.schema.partial().parse(rest) as Record<string, unknown>;
  const cols = Object.keys(data).filter((c) => c in rest && data[c] !== undefined);
  const before = await one<Row>(db, `select * from ${r.table} where id = $1 and archived_at is null`, [id]);
  if (!before) throw notFound(r.label);
  if (before.version !== version) throw stale();
  const sets = cols.map((c, i) => `${c} = $${i + 3}`).concat(["version = version + 1", "updated_at = now()"]);
  const row = await one<Row>(db, `update ${r.table} set ${sets.join(", ")} where id = $1 and version = $2 returning *`, [id, version, ...cols.map((c) => data[c])]);
  if (!row) throw stale();
  const changes = diff(before, row, cols, r.redact);
  if (changes) await audit(db, user, "update", r.table, id, `Updated ${r.label.toLowerCase()} ${r.describe(row)}`, changes);
  return row;
}

export async function archiveResource(db: Db, user: SessionUser, key: string, id: string): Promise<void> {
  const r = resource(key);
  if (!r.archivable || !can(user, writePerm(r, "archive"))) throw forbidden();
  const row = await one<Row>(db, `update ${r.table} set archived_at = now(), version = version + 1 where id = $1 and archived_at is null returning *`, [id]);
  if (!row) throw notFound(r.label);
  await audit(db, user, "archive", r.table, id, `Archived ${r.label.toLowerCase()} ${r.describe(row)}`);
}
