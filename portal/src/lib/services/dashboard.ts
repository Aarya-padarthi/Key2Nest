import "server-only";
import { q, one, type Db } from "../db";
import { can, type SessionUser } from "../permissions";

export type Metric = { label: string; value: number; href?: string; tone?: "warn" | "ok" | "info" };

const n = async (db: Db, sql: string, params: unknown[] = []) => (await one<{ n: number }>(db, `select count(*)::int as n from ${sql}`, params))?.n ?? 0;

/**
 * Every figure is a live aggregate over records the caller is allowed to read; the database
 * policies apply to these queries too, so a count can never reveal a hidden module.
 */
export async function dashboard(db: Db, user: SessionUser) {
  const sections: { title: string; metrics: Metric[] }[] = [];
  const windowDays = (await one<{ v: number }>(db, "select (value #>> '{}')::int as v from settings where key = 'compliance.deadline_window_days'"))?.v ?? 60;
  const management = user.role === "founder" || user.role === "super_admin";
  const adminView = can(user, "employees.edit") || can(user, "onboarding.edit") || can(user, "admin.view") || can(user, "compliance.edit") || can(user, "finance.view");

  if (management || can(user, "employees.edit")) {
    sections.push({ title: "People", metrics: [
      { label: "Active employees", value: await n(db, "employees where archived_at is null and employment_status = 'active'"), href: "/employees" },
      { label: "Starting soon", value: await n(db, "employees where archived_at is null and employment_status = 'pending_start'"), href: "/employees" },
      { label: "In offboarding", value: await n(db, "employees where archived_at is null and employment_status = 'offboarding'"), href: "/employees" },
    ] });
  }
  if (can(user, "onboarding.view")) {
    sections.push({ title: "Onboarding", metrics: [
      { label: "Onboardings in progress", value: await n(db, "onboarding_instances where status = 'in_progress' and kind = 'onboarding'"), href: "/onboarding" },
      { label: "Stages awaiting action", value: await n(db, "onboarding_stages s join onboarding_instances i on i.id = s.instance_id where i.status = 'in_progress' and s.status in ('ready','in_progress')"), href: "/onboarding" },
      { label: "Onboarding exceptions", value: await n(db, "onboarding_stages s join onboarding_instances i on i.id = s.instance_id where i.status = 'in_progress' and s.status = 'exception'"), href: "/onboarding", tone: "warn" },
      { label: "Stages past due", value: await n(db, "onboarding_stages s join onboarding_instances i on i.id = s.instance_id where i.status = 'in_progress' and s.status not in ('completed','skipped') and s.due_date < current_date"), href: "/onboarding", tone: "warn" },
    ] });
  }
  if (can(user, "compliance.view")) {
    sections.push({ title: "Licensing & compliance", metrics: [
      { label: "Active company licences", value: await n(db, "company_licences where archived_at is null and status = 'active'"), href: "/compliance" },
      { label: "Active MLO licences", value: await n(db, "mlo_licences where archived_at is null and status = 'active'"), href: "/compliance" },
      { label: `Renewals due in ${windowDays} days`, value: await n(db, `(select renewal_due_on from company_licences where archived_at is null and status = 'active' union all select renewal_due_on from mlo_licences where archived_at is null and status = 'active') x where renewal_due_on between current_date and current_date + $1::int`, [windowDays]), href: "/compliance", tone: "warn" },
      { label: "Training outstanding", value: await n(db, "training_records where archived_at is null and status in ('required','in_progress','expired')"), href: "/compliance", tone: "warn" },
      { label: "Open compliance exceptions", value: await n(db, "compliance_exceptions where archived_at is null and status <> 'resolved'"), href: "/compliance", tone: "warn" },
    ] });
  }
  if (can(user, "mortgage.view")) {
    sections.push({ title: can(user, "mortgage.view_all") ? "Mortgage operations" : "My pipeline", metrics: [
      { label: "Open leads", value: await n(db, "leads where archived_at is null and status in ('new','contacted','qualified')"), href: "/mortgage" },
      { label: "Loans in pipeline", value: await n(db, "loans where archived_at is null and funding_status in ('not_funded','scheduled')"), href: "/mortgage" },
      { label: "Funded loans", value: await n(db, "loans where archived_at is null and funding_status = 'funded'"), href: "/mortgage", tone: "ok" },
    ] });
  }
  if (can(user, "finance.view")) {
    sections.push({ title: "Finance", metrics: [
      { label: "Compensation records pending", value: await n(db, "compensation_records where archived_at is null and payment_status in ('pending','on_hold')"), href: "/finance" },
      { label: "Open reconciliation items", value: await n(db, "reconciliation_items where archived_at is null and status in ('open','in_progress','exception')"), href: "/finance", tone: "warn" },
    ] });
  }
  if (can(user, "security.view")) {
    const lastBackup = await one<{ performed_on: string; result: string }>(db, "select performed_on::text, result from backup_records where archived_at is null and backup_type = 'backup' order by performed_on desc limit 1");
    sections.push({ title: "Security (recorded items only)", metrics: [
      { label: "Open security exceptions", value: await n(db, "security_exceptions where archived_at is null and status = 'open'"), href: "/admin/security", tone: "warn" },
      { label: "Devices not verified as managed", value: await n(db, "devices where archived_at is null and status = 'in_use' and management_status <> 'enrolled'"), href: "/admin/security", tone: "warn" },
      { label: lastBackup ? `Days since last recorded backup (${lastBackup.result})` : "Backups recorded", value: lastBackup ? Math.floor((Date.now() - new Date(lastBackup.performed_on).getTime()) / 86400000) : 0, href: "/admin/security" },
    ] });
  }

  const approvals =
    (can(user, "wiki.approve") ? await n(db, "wiki_articles where status = 'in_review'") : 0) +
    (can(user, "announcements.approve") ? await n(db, "announcements where status = 'in_review'") : 0) +
    (can(user, "documents.archive") ? await n(db, "archive_requests where status = 'pending'") : 0);

  const myTasks = await q<{ id: string; title: string; due_date: string | null; priority: string; status: string; is_overdue: boolean }>(db,
    `select id, title, due_date::text, priority, status, (due_date < current_date) as is_overdue from tasks
     where archived_at is null and status not in ('done','cancelled') and (assignee_user_id = $1 or assignee_role = $2)
     order by due_date nulls last, created_at limit 8`, [user.id, user.role]);
  const taskCounts = await one<{ open: number; overdue: number; escalated: number }>(db,
    `select count(*)::int as open, count(*) filter (where due_date < current_date)::int as overdue,
       count(*) filter (where due_date + (select (value #>> '{}')::int from settings where key = 'tasks.escalation_days') < current_date)::int as escalated
     from tasks where archived_at is null and status not in ('done','cancelled')
       and (${can(user, "tasks.view_all") && adminView ? "true" : "assignee_user_id = $1 or assignee_role = $2"})`,
    can(user, "tasks.view_all") && adminView ? [] : [user.id, user.role]);

  const missing = can(user, "employees.edit")
    ? await q<{ id: string; employee_code: string; name: string; gaps: string[] }>(db,
      `select id, employee_code, first_name || ' ' || last_name as name,
         array_remove(array[case when joining_date is null then 'joining date' end, case when manager_id is null and job_category <> 'management' then 'reporting manager' end,
           case when work_phone is null then 'work phone' end, case when job_category = 'mlo' and nmls_id is null then 'NMLS ID' end], null) as gaps
       from employees where archived_at is null and employment_status <> 'inactive'
         and (joining_date is null or (manager_id is null and job_category <> 'management') or work_phone is null or (job_category = 'mlo' and nmls_id is null))
       order by last_name limit 10`)
    : [];

  const training = user.employeeId
    ? await q<{ id: string; name: string; status: string; due_on: string | null }>(db,
      "select id, name, status, due_on::text from training_records where employee_id = $1 and archived_at is null and status <> 'completed' order by due_on nulls last", [user.employeeId])
    : [];

  const me = user.employeeId
    ? await one<{ employee_code: string; designation: string; department: string; manager_name: string | null }>(db,
      `select e.employee_code, e.designation, e.department, (select m.first_name || ' ' || m.last_name from employees m where m.id = e.manager_id) as manager_name
       from employees e where e.id = $1`, [user.employeeId])
    : null;

  return { kind: management ? "management" : adminView ? "admin" : "employee", sections, approvals, myTasks, taskCounts, missing, training, me } as const;
}
