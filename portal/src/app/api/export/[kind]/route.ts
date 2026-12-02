import { api } from "@/lib/http";
import { can, type Perm } from "@/lib/permissions";
import { forbidden, notFound } from "@/lib/errors";
import { audit } from "@/lib/audit";
import { listEmployees } from "@/lib/services/employees";
import { listTasks } from "@/lib/services/tasks";
import { listAudit } from "@/lib/services/admin";
import { listResource, type ResourceKey } from "@/lib/resources";

type Rows = Record<string, unknown>[];
const EXPORTS: Record<string, { perm: Perm; columns: string[]; rows: (c: Parameters<Parameters<typeof api>[1]>[0]) => Promise<Rows> }> = {
  employees: { perm: "employees.export", columns: ["employee_code", "first_name", "last_name", "work_email", "work_phone", "designation", "department", "job_category", "manager_name", "joining_date", "employment_status", "nmls_id"], rows: ({ db }) => listEmployees(db) as Promise<Rows> },
  company_licences: { perm: "compliance.export", columns: ["state", "licence_type", "licence_number", "status", "issued_on", "renewal_due_on", "owner_name"], rows: ({ db }) => listResource(db, "company_licences") },
  mlo_licences: { perm: "compliance.export", columns: ["employee_code", "employee_name", "state", "licence_type", "licence_number", "status", "sponsorship_status", "issued_on", "renewal_due_on"], rows: ({ db }) => listResource(db, "mlo_licences") },
  training_records: { perm: "compliance.export", columns: ["employee_code", "employee_name", "name", "status", "due_on", "completed_on", "expires_on"], rows: ({ db }) => listResource(db, "training_records") },
  compensation_records: { perm: "finance.export", columns: ["employee_code", "employee_name", "record_type", "period", "amount_cents", "payment_status", "loan_code"], rows: ({ db, user }) => { if (!can(user, "finance.view_all")) throw forbidden(); return listResource(db, "compensation_records"); } },
  tasks: { perm: "tasks.view_all", columns: ["title", "assignee_name", "priority", "status", "due_date", "employee_name", "module"], rows: ({ db, user }) => listTasks(db, user, "all") as Promise<Rows> },
  audit: { perm: "audit.export", columns: ["at", "actor_label", "action", "entity_type", "entity_id", "summary"], rows: ({ db }) => listAudit(db, { limit: 5000 }) as Promise<Rows> },
};

function cell(v: unknown): string {
  let s = v == null ? "" : v instanceof Date ? v.toISOString() : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // neutralise spreadsheet formulas
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const GET = api<undefined, { kind: string }>({ perm: null, rate: { limit: 30, windowSeconds: 3600 } }, async (c) => {
  const def = EXPORTS[c.params.kind];
  if (!def) throw notFound("Export");
  if (!can(c.user, def.perm)) throw forbidden();
  const rows = await def.rows(c as never);
  await audit(c.db, c.user, "export", c.params.kind as ResourceKey, null, `Exported ${rows.length} ${c.params.kind.replace(/_/g, " ")} rows`, null, c.ip);
  const csv = [def.columns.join(","), ...rows.map((r) => def.columns.map((k) => cell(r[k])).join(","))].join("\r\n");
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="k2n-${c.params.kind}-${new Date().toISOString().slice(0, 10)}.csv"`,
      "Cache-Control": "private, no-store",
    },
  });
});
