import "server-only";
import { q, one, type Db } from "../db";
import { forbidden, notFound } from "../errors";
import { can, type SessionUser } from "../permissions";

export type Metric = { label: string; value: number; href?: string; tone?: "warn" | "ok" | "info" };

const n = async (db: Db, sql: string, params: unknown[] = []) => (await one<{ n: number }>(db, `select count(*)::int as n from ${sql}`, params))?.n ?? 0;

/**
 * Home is personal: the signed-in person's own record, tasks and training. It carries no
 * departmental or company statistics — those live in each module (see moduleMetrics).
 */
export async function home(db: Db, user: SessionUser) {
  const myTasks = await q<{ id: string; title: string; due_date: string | null; priority: string; status: string; is_overdue: boolean }>(db,
    `select id, title, due_date::text, priority, status, (due_date < current_date) as is_overdue from tasks
     where archived_at is null and status not in ('done','cancelled') and (assignee_user_id = $1 or assignee_role = $2)
     order by due_date nulls last, created_at limit 6`, [user.id, user.role]);
  const training = user.employeeId
    ? await q<{ id: string; name: string; status: string; due_on: string | null }>(db,
      "select id, name, status, due_on::text from training_records where employee_id = $1 and archived_at is null and status <> 'completed' order by due_on nulls last", [user.employeeId])
    : [];
  const me = user.employeeId
    ? await one<{ employee_code: string; designation: string; department: string; manager_name: string | null }>(db,
      `select e.employee_code, e.designation, e.department, (select m.first_name || ' ' || m.last_name from employees m where m.id = e.manager_id) as manager_name
       from employees e where e.id = $1`, [user.employeeId])
    : null;
  const approvals =
    (can(user, "wiki.approve") ? await n(db, "wiki_articles where status = 'in_review'") : 0) +
    (can(user, "announcements.approve") ? await n(db, "announcements where status = 'in_review'") : 0) +
    (can(user, "documents.archive") ? await n(db, "archive_requests where status = 'pending'") : 0);
  const kind = user.dashboard === "management" ? "management" : user.dashboard === "admin" ? "admin" : "employee";
  return { kind, me, myTasks, training, approvals } as const;
}

export const METRIC_MODULES = ["people", "onboarding", "compliance", "mortgage", "finance", "security", "tasks"] as const;
export type MetricModule = (typeof METRIC_MODULES)[number];

/**
 * Operational figures for one module, shown on that module's own page. Every figure is a live
 * aggregate over rows the caller may read; database policies apply to these counts too, so a
 * number can never reveal records outside the caller's scope.
 */
export async function moduleMetrics(db: Db, user: SessionUser, module: MetricModule): Promise<Metric[]> {
  switch (module) {
    case "people": {
      if (!can(user, "employees.view") || user.dashboard === "personal") throw forbidden();
      return [
        { label: "Active employees", value: await n(db, "employees where archived_at is null and employment_status = 'active'") },
        { label: "Starting soon", value: await n(db, "employees where archived_at is null and employment_status = 'pending_start'") },
        { label: "In offboarding", value: await n(db, "employees where archived_at is null and employment_status = 'offboarding'"), tone: "warn" },
        ...(can(user, "employees.edit") ? [{ label: "Records with missing information", tone: "warn" as const, value: await n(db,
          "employees where archived_at is null and employment_status <> 'inactive' and (joining_date is null or work_phone is null or (record_group = 'loan_officer' and nmls_id is null))") }] : []),
      ];
    }
    case "onboarding": {
      if (!can(user, "onboarding.view")) throw forbidden();
      const live = "onboarding_stages s join onboarding_instances i on i.id = s.instance_id where i.status = 'in_progress'";
      return [
        { label: "Workflows in progress", value: await n(db, "onboarding_instances where status = 'in_progress'") },
        { label: "Stages awaiting action", value: await n(db, `${live} and s.status in ('ready','in_progress')`) },
        { label: "Exceptions", value: await n(db, `${live} and s.status = 'exception'`), tone: "warn" },
        { label: "Stages past due", value: await n(db, `${live} and s.status not in ('completed','skipped') and s.due_date < current_date`), tone: "warn" },
        { label: "New employees whose type has no onboarding configured", tone: "warn", value: await n(db,
          "employees e where e.archived_at is null and e.employment_status = 'pending_start' and employee_type_onboarding_state(e.record_group) = 'unconfigured' and not exists (select 1 from onboarding_instances i where i.employee_id = e.id)") },
      ];
    }
    case "compliance": {
      if (!can(user, "compliance.view")) throw forbidden();
      const days = (await one<{ v: number }>(db, "select (value #>> '{}')::int as v from settings where key = 'compliance.deadline_window_days'"))?.v ?? 60;
      return [
        { label: "Active company licences", value: await n(db, "company_licences where archived_at is null and status = 'active'") },
        { label: "Active MLO licences", value: await n(db, "mlo_licences where archived_at is null and status = 'active'") },
        { label: `Renewals due in ${days} days`, tone: "warn", value: await n(db, `(select renewal_due_on from company_licences where archived_at is null and status = 'active' union all select renewal_due_on from mlo_licences where archived_at is null and status = 'active') x where renewal_due_on between current_date and current_date + $1::int`, [days]) },
        { label: "Training outstanding", tone: "warn", value: await n(db, "training_records where archived_at is null and status in ('required','in_progress','expired')") },
        { label: "Open exceptions", tone: "warn", value: await n(db, "compliance_exceptions where archived_at is null and status <> 'resolved'") },
      ];
    }
    case "mortgage": {
      if (!can(user, "mortgage.view")) throw forbidden();
      return [
        { label: "Open leads", value: await n(db, "leads where archived_at is null and status in ('new','contacted','qualified')") },
        { label: "Loans in pipeline", value: await n(db, "loans where archived_at is null and funding_status in ('not_funded','scheduled')") },
        { label: "Funded loans", value: await n(db, "loans where archived_at is null and funding_status = 'funded'"), tone: "ok" },
      ];
    }
    case "finance": {
      if (!can(user, "finance.view")) throw forbidden();
      return [
        { label: "Open reconciliation items", tone: "warn", value: await n(db, "reconciliation_items where archived_at is null and status in ('open','in_progress','exception')") },
        { label: "Reconciled items", tone: "ok", value: await n(db, "reconciliation_items where archived_at is null and status = 'reconciled'") },
        ...(can(user, "finance.view_all") ? [{ label: "Compensation records pending", value: await n(db, "compensation_records where archived_at is null and payment_status in ('pending','on_hold')") }] : []),
      ];
    }
    case "security": {
      if (!can(user, "security.view")) throw forbidden();
      const last = await one<{ performed_on: string }>(db, "select performed_on::text from backup_records where archived_at is null and backup_type = 'backup' order by performed_on desc limit 1");
      return [
        { label: "Open security exceptions", tone: "warn", value: await n(db, "security_exceptions where archived_at is null and status = 'open'") },
        { label: "Devices not verified as managed", tone: "warn", value: await n(db, "devices where archived_at is null and status = 'in_use' and management_status <> 'enrolled'") },
        { label: last ? "Days since last recorded backup" : "Backups recorded", value: last ? Math.floor((Date.now() - new Date(last.performed_on).getTime()) / 86400000) : 0 },
      ];
    }
    case "tasks": {
      if (!can(user, "tasks.view")) throw forbidden();
      const all = can(user, "tasks.view_all");
      const c = await one<{ open: number; overdue: number; escalated: number }>(db,
        `select count(*)::int as open, count(*) filter (where due_date < current_date)::int as overdue,
           count(*) filter (where due_date + (select (value #>> '{}')::int from settings where key = 'tasks.escalation_days') < current_date)::int as escalated
         from tasks where archived_at is null and status not in ('done','cancelled') and (${all ? "true" : "assignee_user_id = $1 or assignee_role = $2"})`,
        all ? [] : [user.id, user.role]);
      return [
        { label: all ? "Open tasks" : "My open tasks", value: c?.open ?? 0 },
        { label: "Overdue", value: c?.overdue ?? 0, tone: "warn" },
        { label: "Escalated", value: c?.escalated ?? 0, tone: "warn" },
      ];
    }
    default:
      throw notFound("Module");
  }
}
