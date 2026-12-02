import { pageCtx, lookups, first, type Search } from "@/lib/page";
import { can } from "@/lib/permissions";
import { listEmployees } from "@/lib/services/employees";
import { employeeFields } from "@/lib/forms";
import { MetricStrip, loadMetrics } from "@/components/metrics";
import { PageHead, Denied } from "@/components/page";
import { DataTable, FormButton } from "@/components/ui";

export const metadata = { title: "Employees" };

/** Job category and reporting manager stay in the database but are not shown or sent to the browser. */
function visible<T extends Record<string, unknown>>(row: T) {
  const out: Record<string, unknown> = { ...row };
  for (const hidden of ["job_category", "manager_id", "manager_name"]) delete out[hidden];
  return out;
}

export default async function Employees({ searchParams }: { searchParams: Search }) {
  const { user, run } = await pageCtx();
  if (!can(user, "employees.view")) return <Denied what="the employee directory" />;
  const sp = await searchParams;
  const [rows, l, metrics] = await run(async (db) => [await listEmployees(db), await lookups(db), await loadMetrics(db, user, "people")] as const);
  const manage = can(user, "employees.edit");
  return (
    <>
      <PageHead title="Employee directory" description="The authoritative record for workforce information. Changes here flow to onboarding, licensing, tasks and dashboards."
        actions={can(user, "employees.create") && (
          <FormButton label="Add employee" variant="primary" defaultOpen={first(sp.new) === "1"}
            spec={{ title: "Add employee", fields: employeeFields(l), url: "/api/employees", success: "Employee created. Onboarding, tasks and training records were generated automatically where configured.", redirect: "/employees/{id}",
              intro: "Enter the employee once. A permanent Employee ID is generated and dependent records are created for you." }}
            initial={{ employment_status: "pending_start" }} />
        )} />
      <div className="stack">
      <MetricStrip metrics={metrics} label="People overview" />
      <DataTable
        rows={rows.map((r) => ({ ...visible(r), name: `${r.first_name} ${r.last_name}` }))}
        columns={[
          { key: "name", label: "Name", href: "/employees/{id}" },
          { key: "employee_code", label: "Employee ID" },
          { key: "designation", label: "Designation" },
          { key: "department", label: "Department", hideSm: true },
          { key: "work_email", label: "Work email", hideSm: true },
          { key: "employment_status", label: "Status", type: "badge" },
          ...(manage ? [{ key: "onboarding_done", label: "Onboarding", type: "progress" as const, totalKey: "onboarding_total", hideSm: true }] : []),
        ]}
        searchKeys={["name", "employee_code", "designation", "department", "work_email", "nmls_id"]}
        filters={[{ key: "department", label: "Departments" }, { key: "employment_status", label: "Statuses" }]}
        exportHref={can(user, "employees.export") ? "/api/export/employees" : undefined}
        empty="Add the first employee to get started." />
      </div>
    </>
  );
}
