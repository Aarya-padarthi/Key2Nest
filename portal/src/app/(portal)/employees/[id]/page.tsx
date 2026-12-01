import { notFound } from "next/navigation";
import { pageCtx } from "@/lib/page";
import { can } from "@/lib/permissions";
import { AppError } from "@/lib/errors";
import { PageHead, Denied } from "@/components/page";
import { EmployeeProfile, loadProfile } from "@/components/employee-profile";

export const metadata = { title: "Employee" };

export default async function EmployeePage({ params }: { params: Promise<{ id: string }> }) {
  const { user, run } = await pageCtx();
  if (!can(user, "employees.view")) return <Denied what="employee records" />;
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const p = await run((db) => loadProfile(db, user, id)).catch((e) => { if (e instanceof AppError && e.status === 404) notFound(); throw e; });
  return (
    <>
      <PageHead title={`${p.employee.first_name} ${p.employee.last_name}`} crumbs={[{ label: "Employees", href: "/employees" }]} description={`${p.employee.designation} · ${p.employee.department} · ${p.employee.employee_code}`} />
      <EmployeeProfile p={p} user={user} />
    </>
  );
}
