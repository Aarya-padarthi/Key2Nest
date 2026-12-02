import "server-only";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { q, one, type Db } from "../db";
import { audit, diff } from "../audit";
import { conflict, forbidden, invalid, notFound, stale } from "../errors";
import { TYPE_KEY, can, type SessionUser } from "../permissions";
import { zDate, zOptId, zOptText, zText } from "../http";
import { startWorkflow } from "./workflows";

import { JOB_CATEGORIES } from "../jobs";
export { JOB_CATEGORIES };
export const EMPLOYMENT_STATUSES = ["pending_start", "active", "on_leave", "offboarding", "inactive"] as const;

export const employeeInput = z.object({
  first_name: zText(80),
  last_name: zText(80),
  preferred_name: zOptText(80),
  work_email: z.email("Enter a valid email").trim().toLowerCase().max(200),
  work_phone: zOptText(40),
  designation: zText(120),
  /** Retained for future use; not entered on forms. */
  department: zOptText(80),
  /** Retained for future use; no longer entered on forms. Still accepted when supplied. */
  job_category: z.union([z.enum(JOB_CATEGORIES), z.literal(""), z.null()]).optional().transform((v) => v || null),
  manager_id: zOptId,
  joining_date: zDate,
  employment_status: z.enum(["pending_start", "active", "on_leave"]).default("pending_start"),
  nmls_id: z.union([z.string().trim().regex(/^\d{4,12}$/, "NMLS ID must be 4–12 digits"), z.literal(""), z.null()]).optional().transform((v) => v || null),
  responsibilities: zOptText(),
  /** Employee Type (column record_group). Separate from the designation and from the security profile. */
  record_group: z.union([z.string().regex(TYPE_KEY), z.literal(""), z.null()]).optional().transform((v) => v || undefined),
});
// Legacy only: an API caller that still sends a job category gets the matching employee type, and a
// type with exactly one matching legacy category keeps that column populated. Nothing else is assumed.
const GROUP_BY_CATEGORY: Record<string, string> = { management: "founder", mlo: "loan_officer", administration: "admin" };
const CATEGORY_BY_GROUP: Record<string, (typeof JOB_CATEGORIES)[number]> = { founder: "management", loan_officer: "mlo", admin: "administration" };
const FIELDS = Object.keys(employeeInput.shape);

export const personnelInput = z.object({
  personal_email: z.union([z.email(), z.literal(""), z.null()]).optional().transform((v) => v || null),
  personal_phone: zOptText(40),
  emergency_contact: zOptText(200),
  confidential_notes: zOptText(),
  version: z.number().int().positive(),
});

export type EmployeeRow = {
  id: string; employee_code: string; first_name: string; last_name: string; preferred_name: string | null;
  work_email: string; work_phone: string | null; designation: string; department: string | null; job_category: string | null;
  manager_id: string | null; manager_name: string | null; record_group: string; employee_type: string | null; joining_date: string | null; employment_status: string;
  nmls_id: string | null; responsibilities: string | null; personnel_folder_id: string | null; version: number;
  created_at: string; updated_at: string; archived_at: string | null;
};

const SELECT = `select e.id, e.employee_code, e.first_name, e.last_name, e.preferred_name, e.work_email, e.work_phone,
  e.designation, e.department, e.job_category, e.manager_id, e.joining_date::text, e.employment_status, e.nmls_id,
  e.responsibilities, e.personnel_folder_id, e.record_group, (select t.name from employee_types t where t.key = e.record_group) as employee_type, e.version, e.created_at, e.updated_at, e.archived_at,
  (select m.first_name || ' ' || m.last_name from employees m where m.id = e.manager_id) as manager_name
  from employees e`;

export async function listEmployees(db: Db, opts: { includeArchived?: boolean } = {}) {
  return q<EmployeeRow & { onboarding_total: number; onboarding_done: number; licences_active: number; licences_total: number }>(
    db,
    `select x.*,
       (select count(*)::int from onboarding_stages s join onboarding_instances i on i.id = s.instance_id where s.employee_id = x.id and i.kind = 'onboarding') as onboarding_total,
       (select count(*)::int from onboarding_stages s join onboarding_instances i on i.id = s.instance_id where s.employee_id = x.id and i.kind = 'onboarding' and s.status in ('completed','skipped')) as onboarding_done,
       (select count(*)::int from mlo_licences l where l.employee_id = x.id and l.archived_at is null and l.status = 'active') as licences_active,
       (select count(*)::int from mlo_licences l where l.employee_id = x.id and l.archived_at is null) as licences_total
     from (${SELECT}) x ${opts.includeArchived ? "" : "where x.archived_at is null"} order by x.last_name, x.first_name`);
}

export async function getEmployee(db: Db, id: string) {
  const e = await one<EmployeeRow>(db, `${SELECT} where e.id = $1`, [id]);
  if (!e) throw notFound("Employee");
  return e;
}

async function requireSelectableType(db: Db, key: string) {
  const t = await one<{ is_selectable: boolean }>(db, "select is_selectable from employee_types where key = $1", [key]);
  if (!t) throw invalid("Unknown employee type.", { record_group: "Choose an employee type from the list." });
  if (!t.is_selectable) throw invalid("This employee type is not available for selection.", { record_group: "Choose an available employee type." });
}

async function checkManager(db: Db, managerId: string | null, selfId?: string) {
  if (!managerId) return;
  if (managerId === selfId) throw invalid("An employee cannot report to themselves.", { manager_id: "Choose a different manager." });
  const ok = await one(db, "select 1 from employees where id = $1 and archived_at is null", [managerId]);
  if (!ok) throw invalid("Reporting manager not found.", { manager_id: "Choose an existing employee." });
  if (selfId) {
    const loop = await one(db,
      `with recursive chain as (select id, manager_id from employees where id = $1
         union all select e.id, e.manager_id from employees e join chain c on e.id = c.manager_id)
       select 1 from chain where id = $2 limit 1`, [managerId, selfId]);
    if (loop) throw invalid("This would create a circular reporting line.", { manager_id: "Choose a different manager." });
  }
}

/**
 * Single-entry employee creation. One transaction creates the employee, the permanent
 * Employee ID, the personnel placeholder, the document location reference, the onboarding
 * workflow with its first tasks, and the applicable training records.
 */
export async function createEmployee(db: Db, user: SessionUser, raw: unknown) {
  if (!can(user, "employees.create")) throw forbidden();
  const input = employeeInput.parse(raw);
  input.record_group ??= input.job_category ? GROUP_BY_CATEGORY[input.job_category] ?? "staff" : undefined;
  if (!input.record_group) throw invalid("Choose an employee type.", { record_group: "Required." });
  await requireSelectableType(db, input.record_group);
  input.job_category ??= CATEGORY_BY_GROUP[input.record_group] ?? null;
  const allowed = await one<{ ok: boolean }>(db, "select app_edits_group($1) as ok", [input.record_group]);
  if (!allowed?.ok) throw forbidden("You are not authorised to create employees of this type.");
  await checkManager(db, input.manager_id);
  const cols = FIELDS;
  const data = input as Record<string, unknown>;
  const emp = await one<EmployeeRow>(db,
    `insert into employees (${cols.join(",")}) values (${cols.map((_, i) => `$${i + 1}`).join(",")}) returning id, employee_code, version`,
    cols.map((c) => data[c]));
  if (!emp) throw forbidden();

  await db.query("insert into personnel_records (employee_id) values ($1)", [emp.id]);

  // Document location: a stable folder reference under Personnel_Records (synthetic repository in development).
  const folderId = randomUUID();
  await db.query(
    `insert into folders (id, parent_id, name, path, access_module, is_frozen)
     select $1, f.id, $2, f.path || '/' || $2, 'personnel', false from (
       select id, path from folders_ref('01_People_and_Onboarding/Personnel_Records')) f`,
    [folderId, emp.employee_code]);
  await db.query("update employees set personnel_folder_id = $2 where id = $1", [emp.id, folderId]);

  const workflowId = await startWorkflow(db, user, emp.id, "onboarding");

  const training = await q<{ name: string }>(db,
    `insert into training_records (employee_id, name, status)
     select $1, r.name, 'required' from training_requirements r
     where r.is_active and r.archived_at is null and $2 = any(r.applies_to_types)
     on conflict do nothing returning name`, [emp.id, input.record_group]);
  // No workflow started: say why. An unconfigured type is reported, never silently skipped.
  const state = workflowId ? "started" : (await one<{ s: string }>(db, "select employee_type_onboarding_state($1) as s", [input.record_group]))?.s ?? "unconfigured";

  await audit(db, user, "create", "employee", emp.id, `Created employee ${emp.employee_code} (${input.first_name} ${input.last_name})`, {
    ...diff({}, data, cols),
    generated: { onboarding: state, training_records: training.map((t) => t.name), document_folder: true },
  });
  return { id: emp.id, employee_code: emp.employee_code, onboarding_started: Boolean(workflowId), onboarding_state: state, training_records: training.length };
}

export async function updateEmployee(db: Db, user: SessionUser, id: string, raw: unknown) {
  if (!can(user, "employees.edit")) throw forbidden();
  const { version, ...rest } = z.object({ version: z.number().int().positive() }).loose().parse(raw);
  const input = employeeInput.partial().parse(rest) as Record<string, unknown>;
  const cols = Object.keys(input).filter((c) => c in rest && input[c] !== undefined);
  const before = await one<EmployeeRow>(db, "select *, joining_date::text as joining_date from employees where id = $1 and archived_at is null", [id]);
  if (!before) throw notFound("Employee");
  // Viewing a record does not imply editing it (e.g. an Admin viewing another Admin's profile).
  const editable = await one<{ ok: boolean }>(db, "select app_edits_group($1) as ok", [before.record_group]);
  if (!editable?.ok) throw forbidden("You can view this record but are not authorised to edit it.");
  if (before.version !== version) throw stale();
  if (["offboarding", "inactive"].includes(before.employment_status) && cols.includes("employment_status")) {
    throw conflict("Employment status is controlled by the offboarding workflow for this employee.");
  }
  if (cols.includes("manager_id") && input.manager_id !== before.manager_id) await checkManager(db, input.manager_id as string | null, id);
  if (cols.includes("record_group") && input.record_group !== before.record_group) {
    const ok = await one<{ ok: boolean }>(db, "select app_edits_group($1) as ok", [input.record_group]);
    if (!ok?.ok) throw forbidden("You are not authorised to change an employee to this type.");
    await requireSelectableType(db, input.record_group as string);
  }
  if (!cols.length) return before;
  const after = await one<EmployeeRow>(db,
    `update employees set ${cols.map((c, i) => `${c} = $${i + 3}`).join(", ")}, version = version + 1, updated_at = now()
     where id = $1 and version = $2 returning *, joining_date::text as joining_date`,
    [id, version, ...cols.map((c) => input[c])]);
  if (!after) throw stale();
  // Keep the linked portal account's display name and sign-in email aligned with the authoritative record.
  await db.query("select sync_portal_user_from_employee($1)", [id]);
  const changes = diff(before as unknown as Record<string, unknown>, after as unknown as Record<string, unknown>, cols);
  if (changes) await audit(db, user, "update", "employee", id, `Updated employee ${after.employee_code}`, changes);
  return after;
}

export async function getPersonnel(db: Db, employeeId: string) {
  // Returns null when the caller may not see the confidential record (database policy).
  return one<{ employee_id: string; personal_email: string | null; personal_phone: string | null; emergency_contact: string | null; confidential_notes: string | null; version: number }>(
    db, "select * from personnel_records where employee_id = $1", [employeeId]);
}

export async function updatePersonnel(db: Db, user: SessionUser, employeeId: string, raw: unknown) {
  if (!can(user, "personnel.edit")) throw forbidden();
  const { version, ...data } = personnelInput.parse(raw);
  const before = await getPersonnel(db, employeeId);
  if (!before) throw notFound("Personnel record");
  if (before.version !== version) throw stale();
  const cols = Object.keys(data);
  const d = data as Record<string, unknown>;
  const after = await one(db,
    `update personnel_records set ${cols.map((c, i) => `${c} = $${i + 3}`).join(", ")}, version = version + 1, updated_at = now()
     where employee_id = $1 and version = $2 returning *`, [employeeId, version, ...cols.map((c) => d[c])]);
  if (!after) throw stale();
  const changes = diff(before, after, cols, true); // confidential values never enter the audit trail
  if (changes) await audit(db, user, "update", "employee", employeeId, "Updated confidential personnel record", changes);
  return after;
}

export async function startOffboarding(db: Db, user: SessionUser, id: string, raw: unknown) {
  if (!can(user, "employees.archive")) throw forbidden();
  const { version } = z.object({ version: z.number().int().positive() }).parse(raw);
  const emp = await one<EmployeeRow>(db,
    `update employees set employment_status = 'offboarding', version = version + 1, updated_at = now()
     where id = $1 and version = $2 and employment_status not in ('offboarding','inactive') and archived_at is null returning id, employee_code`, [id, version]);
  if (!emp) {
    const cur = await one<{ version: number; employment_status: string }>(db, "select version, employment_status from employees where id = $1", [id]);
    if (!cur) throw notFound("Employee");
    if (cur.version !== version) throw stale();
    throw conflict("Offboarding has already been started for this employee.");
  }
  await audit(db, user, "offboarding.start", "employee", id, `Started offboarding for ${emp.employee_code}`);
  const wf = await startWorkflow(db, user, id, "offboarding");
  return { workflow_started: Boolean(wf) };
}

export async function archiveEmployee(db: Db, user: SessionUser, id: string) {
  if (!can(user, "employees.archive")) throw forbidden();
  const cur = await one<{ employment_status: string; employee_code: string }>(db, "select employment_status, employee_code from employees where id = $1 and archived_at is null", [id]);
  if (!cur) throw notFound("Employee");
  if (cur.employment_status !== "inactive") throw conflict("Only inactive employees can be archived. Complete offboarding first.");
  const done = await db.query("update employees set archived_at = now(), version = version + 1 where id = $1", [id]);
  if (!done.rowCount) throw forbidden("You are not authorised to archive this record. Nothing was changed.");
  await audit(db, user, "archive", "employee", id, `Archived employee ${cur.employee_code}`);
}

export async function employeeHistory(db: Db, id: string) {
  return q<{ id: string; at: string; actor_label: string | null; action: string; summary: string; changes: unknown }>(
    db, "select id::text, at, actor_label, action, summary, changes from audit_log where entity_type = 'employee' and entity_id = $1 order by at desc limit 100", [id]);
}

/**
 * Marks an employee as having left when no offboarding workflow applies to them (or after it has
 * finished). Becoming inactive revokes the person's portal access in the database, whatever their
 * employee type or security profile.
 */
export async function markLeft(db: Db, user: SessionUser, id: string) {
  if (!can(user, "employees.archive")) throw forbidden();
  const e = await one<{ employee_code: string; employment_status: string; record_group: string }>(db, "select employee_code, employment_status, record_group from employees where id = $1 and archived_at is null", [id]);
  if (!e) throw notFound("Employee");
  if (id === user.employeeId) throw forbidden("You cannot mark your own record as left.");
  if (e.employment_status === "inactive") throw conflict("This employee is already inactive.");
  const ok = await one<{ ok: boolean }>(db, "select app_edits_group($1) as ok", [e.record_group]);
  if (!ok?.ok) throw forbidden("You can view this record but are not authorised to change it.");
  const open = await one(db, "select 1 from onboarding_instances where employee_id = $1 and kind = 'offboarding' and status = 'in_progress'", [id]);
  if (open) throw conflict("Offboarding steps are still in progress. Complete them first.");
  await db.query("select finish_offboarding($1)", [id]);
  await audit(db, user, "employee.left", "employee", id, `Marked ${e.employee_code} as inactive; portal access revoked`);
}
