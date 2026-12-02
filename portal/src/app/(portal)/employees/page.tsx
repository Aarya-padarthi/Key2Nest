import { pageCtx, lookups, first, type Search } from "@/lib/page";
import { can } from "@/lib/permissions";
import { listEmployees } from "@/lib/services/employees";
import { employeeFields } from "@/lib/forms";
import { redirect } from "next/navigation";
import { seesPeople } from "@/lib/nav";
import { PageHead, Denied } from "@/components/page";
import { PeopleTabs } from "@/components/areas";
import { DataTable, FormButton } from "@/components/ui";

export const metadata = { title: "Employees" };

/** Job category and reporting manager stay in the database but are not shown or sent to the browser. */
function visible<T extends Record<string, unknown>>(row: T) {
  const out: Record<string, unknown> = { ...row };
  for (const hidden of ["job_category", "manager_id", "manager_name", "department", "preferred_name", "responsibilities"]) delete out[hidden];
  return out;
}

export default async function Employees({ searchParams }: { searchParams: Search }) {
  const { user, run } = await pageCtx();
  if (!can(user, "employees.view")) return <Denied what="the employee directory" />;
  if (!seesPeople(user)) redirect("/profile"); // a Loan Officer's People area is their own profile
  const sp = await searchParams;
  const [rows, l] = await run(async (db) => [await listEmployees(db), await lookups(db)] as const);
  const manage = can(user, "employees.edit");
  return (
    <>
      <PageHead title="People" description="Employee profiles, MLO onboarding, licensing and training."
        actions={can(user, "employees.create") && (
          <FormButton label="Add employee" variant="primary" defaultOpen={first(sp.new) === "1"}
            spec={{ title: "Add employee", fields: employeeFields(l), url: "/api/employees", success: "Employee created. Portal access is not enabled until you approve it on the profile.", redirect: "/employees/{id}",
              intro: "An Employee ID is generated automatically. For a Loan Officer, the onboarding steps start straight away." }}
            initial={{ employment_status: "pending_start", record_group: l.types.length === 1 ? l.types[0].value : "" }} />
        )} />
      <PeopleTabs user={user} current="directory" />
      <div className="stack">
      <DataTable
        rows={rows.map((r) => ({ ...visible(r), name: `${r.first_name} ${r.last_name}` }))}
        columns={[
          { key: "name", label: "Name", href: "/employees/{id}" },
          { key: "employee_code", label: "Employee ID" },
          { key: "designation", label: "Designation" },
          { key: "employee_type", label: "Employee Type", hideSm: true },
          { key: "work_email", label: "Company email", hideSm: true },
          { key: "employment_status", label: "Status", type: "badge" },
          ...(manage ? [{ key: "onboarding_done", label: "Onboarding", type: "progress" as const, totalKey: "onboarding_total", hideSm: true }] : []),
        ]}
        searchKeys={["name", "employee_code", "designation", "employee_type", "work_email", "nmls_id"]}
        filters={[{ key: "employee_type", label: "Employee types" }, { key: "employment_status", label: "Statuses" }]}
        exportHref={can(user, "employees.export") ? "/api/export/employees" : undefined}
        empty="Add the first employee to get started." />
      </div>
    </>
  );
}
