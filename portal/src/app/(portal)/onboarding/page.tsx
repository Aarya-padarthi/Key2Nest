import { pageCtx } from "@/lib/page";
import { can } from "@/lib/permissions";
import { q } from "@/lib/db";
import { PeopleTabs } from "@/components/areas";
import { PageHead, Denied } from "@/components/page";
import { DataTable } from "@/components/ui";
import Link from "next/link";

export const metadata = { title: "Onboarding" };

export default async function Onboarding() {
  const { user, run } = await pageCtx();
  if (!can(user, "onboarding.view")) return <Denied what="onboarding" />;
  const rows = await run((db) => q(db,
    `select i.id as instance_id, e.id, e.employee_code, e.first_name || ' ' || e.last_name as name, e.designation, i.kind, i.status, t.name as workflow, t.config_status,
       i.started_at, (select count(*)::int from onboarding_stages s where s.instance_id = i.id) as total,
       (select count(*)::int from onboarding_stages s where s.instance_id = i.id and s.status in ('completed','skipped')) as done,
       (select count(*)::int from onboarding_stages s where s.instance_id = i.id and s.status = 'exception') as exceptions,
       (select s.name from onboarding_stages s where s.instance_id = i.id and s.status in ('ready','in_progress','waiting','exception') order by s.sort limit 1) as next_step,
       case when exists (select 1 from onboarding_stages s where s.instance_id = i.id and s.in_cleared) and not exists (select 1 from onboarding_stages s where s.instance_id = i.id and s.in_cleared and s.status not in ('completed','skipped')) then 'cleared' else '' end as cleared,
       (select min(s.due_date)::text from onboarding_stages s where s.instance_id = i.id and s.status not in ('completed','skipped')) as next_due
     from onboarding_instances i join employees e on e.id = i.employee_id join workflow_templates t on t.id = i.template_id
     order by (i.status = 'in_progress') desc, i.started_at desc`));
  return (
    <>
      <PageHead title="MLO onboarding" crumbs={[{ label: "People", href: "/employees" }]} description="Each new Loan Officer follows the onboarding SOP step by step. Steps start automatically when the employee is added."
        actions={can(user, "onboarding.manage") && <Link className="btn" href="/admin/workflows">Configure workflows</Link>} />
      <PeopleTabs user={user} current="onboarding" />
      <div className="stack">
      <DataTable rows={rows.map((r) => ({ ...r, id: r.instance_id, employee_id: r.id }))}
        columns={[
          { key: "name", label: "Employee", href: "/onboarding/{employee_id}" },
          { key: "employee_code", label: "Employee ID" },
          { key: "done", label: "Progress", type: "progress", totalKey: "total" },
          { key: "next_step", label: "Next step", hideSm: true },
          { key: "cleared", label: "Cleared", type: "badge" },
          { key: "status", label: "Status", type: "badge" },
        ]}
        searchKeys={["name", "employee_code", "workflow"]} filters={[{ key: "status", label: "Statuses" }]}
        empty="Onboarding starts automatically when an employee is added in a job category that has a workflow configured." />
      </div>
    </>
  );
}
