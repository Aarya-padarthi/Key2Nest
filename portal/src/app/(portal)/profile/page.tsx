import { pageCtx } from "@/lib/page";
import { PageHead } from "@/components/page";
import { EmployeeProfile, loadProfile } from "@/components/employee-profile";

export const metadata = { title: "My profile" };

export default async function Profile() {
  const { user, run } = await pageCtx();
  if (!user.employeeId) {
    return (<><PageHead title="My profile" /><div className="card"><dl className="dl"><dt>Name</dt><dd>{user.name}</dd><dt>Email</dt><dd>{user.email}</dd></dl><p className="muted" style={{ marginTop: 12 }}>This portal account is not linked to an employee record.</p></div></>);
  }
  const p = await run((db) => loadProfile(db, user, user.employeeId!));
  return (
    <>
      <PageHead title="My profile" description={`${p.employee.designation} · ${p.employee.department} · ${p.employee.employee_code}`} />
      <EmployeeProfile p={p} user={user} />
    </>
  );
}
