import { pageCtx, lookups, first, opts, type Search } from "@/lib/page";
import { can } from "@/lib/permissions";
import { seesPeople } from "@/lib/nav";
import { listResource } from "@/lib/resources";
import { PageHead } from "@/components/page";
import { PeopleTabs } from "@/components/areas";
import { Badge, DataTable, FormButton, type FieldDef, type RowAction } from "@/components/ui";
import { licenceFields, trainingFields } from "@/components/employee-profile";

export const metadata = { title: "Licensing & training" };
const LICENCE_STATUS = opts(["not_started", "pending", "active", "expired", "surrendered", "withdrawn"]);

/** Licensing (company approvals and each Loan Officer's states) and training records. Loan Officers see only their own. */
export default async function Compliance({ searchParams }: { searchParams: Search }) {
  const { user, run } = await pageCtx();
  const sp = await searchParams;
  const all = can(user, "compliance.view") && seesPeople(user);
  const requested = first(sp.tab);
  const tab = requested === "training" ? "training" : requested === "requirements" && can(user, "compliance.manage") ? "requirements" : "licensing";
  const d = await run(async (db) => ({
    l: await lookups(db),
    company: all ? await listResource(db, "company_licences") : [],
    mlo: await listResource(db, "mlo_licences"),
    training: await listResource(db, "training_records"),
    requirements: tab === "requirements" ? await listResource(db, "training_requirements") : [],
  }));
  const create = can(user, "compliance.create"), edit = can(user, "compliance.edit");
  const arch = (res: string): RowAction[] => can(user, "compliance.archive") ? [{ label: "Archive", variant: "danger", method: "DELETE", url: `/api/r/${res}/{id}`, confirm: "Archive this record? It is retained with its history.", success: "Record archived." }] : [];
  const companyFields: FieldDef[] = [
    { name: "state", label: "State", required: true, placeholder: "TX" }, { name: "licence_type", label: "Company licence type", required: true },
    { name: "status", label: "Status", type: "select", options: LICENCE_STATUS, required: true }, { name: "notes", label: "Notes", type: "textarea" },
  ];
  const withEmp = (f: FieldDef[], options = d.l.employees): FieldDef[] => [{ name: "employee_id", label: "Employee", type: "select", options, required: true, wide: true, createOnly: true }, ...f];
  const reqFields: FieldDef[] = [
    { name: "name", label: "Training name", required: true, wide: true },
    { name: "applies_to_types", label: "Applies to employee types", type: "multi", options: d.l.allTypes, help: "Only tick a type once this requirement is confirmed for it." },
    { name: "config_status", label: "Rule status", type: "select", options: opts(["pending_configuration", "confirmed"]), required: true }, { name: "is_active", label: "Active", type: "checkbox" },
  ];
  // State grid, as in the company's licence register: one row per state, the company, then each Loan Officer.
  const people = [...new Map(d.mlo.map((r) => [String(r.employee_id), String(r.employee_name ?? "—")])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const states = [...new Set([...d.company.map((r) => String(r.state)), ...d.mlo.map((r) => String(r.state))])].sort();
  const cell = (state: string, emp: string) => d.mlo.find((r) => r.state === state && r.employee_id === emp);
  return (
    <>
      <PageHead title={tab === "requirements" ? "Training requirements" : all ? "Licensing & training" : "My licences & training"} crumbs={[{ label: all ? "People" : "My Profile", href: all ? "/employees" : "/profile" }]}
        description={tab === "requirements" ? "Which training applies to which employee type. Nothing is assigned until a requirement is confirmed." : all ? "Company state approvals, each Loan Officer's licensed states and sponsorship, and training records. Only what is entered here is shown; no renewal dates are assumed." : "Your own licence and training records."} />
      {tab !== "requirements" && <PeopleTabs user={user} current={tab} />}
      <div className="stack">
        {tab === "licensing" && <>
          {all && states.length > 0 && (
            <section className="card flush" aria-label="Licence register by state">
              <div className="table-wrap"><table>
                <thead><tr><th>State</th><th>Company</th>{people.map(([id, name]) => <th key={id}>{name}</th>)}</tr></thead>
                <tbody>{states.map((st) => {
                  const co = d.company.filter((r) => r.state === st);
                  return (
                    <tr key={st}>
                      <td><b>{st}</b></td>
                      <td>{co.length ? co.map((r) => <span key={r.id} title={String(r.licence_type)}><Badge value={r.status} /> </span>) : <span className="muted">—</span>}</td>
                      {people.map(([id]) => { const c = cell(st, id); return <td key={id}>{c ? <><Badge value={c.status} />{c.sponsorship_status === "approved" ? <span className="small muted"> · sponsored</span> : c.sponsorship_status === "requested" ? <span className="small muted"> · sponsorship requested</span> : null}</> : <span className="muted">—</span>}</td>; })}
                    </tr>
                  );
                })}</tbody>
              </table></div>
            </section>
          )}
          <section>
            <div className="spread" style={{ marginBottom: 8 }}><h2>{all ? "Loan Officer licences" : "My licences"}</h2>
              {create && <FormButton small label="Add licence" variant="primary" spec={{ title: "Add Loan Officer licence", url: "/api/r/mlo_licences", fields: withEmp(licenceFields, d.l.mlos), success: "Licence recorded." }} initial={{ status: "active", sponsorship_status: "not_requested" }} />}
            </div>
            <DataTable rows={d.mlo} columns={[...(all ? [{ key: "employee_name", label: "Employee", href: "/employees/{employee_id}" }] : []), { key: "state", label: "State" }, { key: "status", label: "Licence", type: "badge" as const }, { key: "sponsorship_status", label: "Sponsorship", type: "badge" as const }, { key: "sponsorship_approved_on", label: "Sponsorship approved", type: "date" as const, hideSm: true }]}
              filters={all ? [{ key: "state", label: "States" }, { key: "sponsorship_status", label: "Sponsorship" }] : undefined} edit={edit ? { spec: { title: "Edit licence", fields: licenceFields }, url: "/api/r/mlo_licences/{id}" } : undefined} actions={arch("mlo_licences")} empty="No licence records." />
          </section>
          {all && (
            <section>
              <div className="spread" style={{ marginBottom: 8 }}><h2>Company state approvals</h2>
                {create && <FormButton small label="Add state" spec={{ title: "Add company state approval", url: "/api/r/company_licences", fields: companyFields, success: "Company approval recorded." }} initial={{ status: "pending" }} />}
              </div>
              <DataTable rows={d.company} columns={[{ key: "state", label: "State" }, { key: "licence_type", label: "Licence type" }, { key: "status", label: "Status", type: "badge" }]}
                edit={edit ? { spec: { title: "Edit company approval", fields: companyFields }, url: "/api/r/company_licences/{id}" } : undefined} actions={arch("company_licences")} empty="No company approvals recorded." />
            </section>
          )}
        </>}
        {tab === "training" && <>
          {create && <div><FormButton label="Add training record" variant="primary" spec={{ title: "Add training record", url: "/api/r/training_records", fields: withEmp(trainingFields), success: "Training record added." }} initial={{ status: "required" }} /></div>}
          <DataTable rows={d.training} columns={[...(all ? [{ key: "employee_name", label: "Employee", href: "/employees/{employee_id}" }] : []), { key: "name", label: "Training or certification" }, { key: "status", label: "Status", type: "badge" as const }, { key: "completed_on", label: "Completed", type: "date" as const }, { key: "expires_on", label: "Expires", type: "date" as const, hideSm: true }]}
            filters={all ? [{ key: "status", label: "Statuses" }] : undefined} edit={edit ? { spec: { title: "Edit training record", fields: trainingFields }, url: "/api/r/training_records/{id}" } : undefined} actions={arch("training_records")} empty="No training records." />
        </>}
        {tab === "requirements" && <>
          <div><FormButton label="Add requirement" variant="primary" spec={{ title: "Add training requirement", url: "/api/r/training_requirements", fields: reqFields, success: "Requirement added. It applies to employees created from now on." }} initial={{ is_active: true, config_status: "pending_configuration", applies_to_types: [] }} /></div>
          <DataTable rows={d.requirements.map((r) => ({ ...r, applies_to_names: (r.applies_to_types as string[]).map((k) => d.l.allTypes.find((t) => t.value === k)?.label ?? k) }))}
            columns={[{ key: "name", label: "Requirement" }, { key: "applies_to_names", label: "Applies to employee types", type: "list" }, { key: "is_active", label: "Active", type: "bool" }, { key: "config_status", label: "Rule status", type: "badge" }]}
            edit={{ spec: { title: "Edit training requirement", fields: reqFields }, url: "/api/r/training_requirements/{id}" }} />
        </>}
      </div>
    </>
  );
}
