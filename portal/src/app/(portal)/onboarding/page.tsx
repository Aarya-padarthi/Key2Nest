import { pageCtx } from "@/lib/page";
import { can } from "@/lib/permissions";
import { q } from "@/lib/db";
import { MetricStrip, loadMetrics } from "@/components/metrics";
import { PageHead, Denied } from "@/components/page";
import { DataTable } from "@/components/ui";
import Link from "next/link";

export const metadata = { title: "Onboarding" };

export default async function Onboarding() {
  const { user, run } = await pageCtx();
  if (!can(user, "onboarding.view")) return <Denied what="onboarding" />;
  const [rows, metrics] = await run(async (db) => [await q(db,
    `select i.id as instance_id, e.id, e.employee_code, e.first_name || ' ' || e.last_name as name, e.designation, i.kind, i.status, t.name as workflow, t.config_status,
       i.started_at, (select count(*)::int from onboarding_stages s where s.instance_id = i.id) as total,
       (select count(*)::int from onboarding_stages s where s.instance_id = i.id and s.status in ('completed','skipped')) as done,
       (select count(*)::int from onboarding_stages s where s.instance_id = i.id and s.status = 'exception') as exceptions,
       (select min(s.due_date)::text from onboarding_stages s where s.instance_id = i.id and s.status not in ('completed','skipped')) as next_due
     from onboarding_instances i join employees e on e.id = i.employee_id join workflow_templates t on t.id = i.template_id
     order by (i.status = 'in_progress') desc, i.started_at desc`), await loadMetrics(db, user, "onboarding")] as const);
  return (
    <>
      <PageHead title="Onboarding" description="Workflows are created automatically when an applicable employee is added. Each stage creates its task for the owning team as soon as its dependencies are met."
        actions={can(user, "onboarding.manage") && <Link className="btn" href="/admin/workflows">Configure workflows</Link>} />
      <div className="stack">
      <MetricStrip metrics={metrics} label="Onboarding overview" />
      <DataTable rows={rows.map((r) => ({ ...r, id: r.instance_id, employee_id: r.id }))}
        columns={[
          { key: "name", label: "Employee", href: "/onboarding/{employee_id}" },
          { key: "employee_code", label: "Employee ID" },
          { key: "kind", label: "Workflow", type: "badge" },
          { key: "done", label: "Progress", type: "progress", totalKey: "total" },
          { key: "exceptions", label: "Exceptions" },
          { key: "next_due", label: "Next due", type: "date" },
          { key: "status", label: "Status", type: "badge" },
        ]}
        searchKeys={["name", "employee_code", "workflow"]} filters={[{ key: "status", label: "Statuses" }, { key: "kind", label: "Workflows" }]}
        empty="Onboarding starts automatically when an employee is added in a job category that has a workflow configured." />
      </div>
    </>
  );
}
