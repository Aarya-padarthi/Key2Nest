import { pageCtx, lookups, first, opts, type Search } from "@/lib/page";
import { can } from "@/lib/permissions";
import { listResource } from "@/lib/resources";
import { MetricStrip, loadMetrics } from "@/components/metrics";
import { PageHead, Tabs, Synthetic } from "@/components/page";
import { DataTable, FormButton, type FieldDef, type RowAction } from "@/components/ui";
import { licenceFields, trainingFields } from "@/components/employee-profile";

export const metadata = { title: "Compliance & Licensing" };
const LICENCE_STATUS = opts(["not_started", "pending", "active", "expired", "surrendered", "withdrawn"]);

export default async function Compliance({ searchParams }: { searchParams: Search }) {
  const { user, run } = await pageCtx();
  const sp = await searchParams;
  const all = can(user, "compliance.view");
  const tabs = [
    ...(all ? [{ key: "deadlines", label: "Deadlines & gaps" }, { key: "company", label: "Company licences" }] : []),
    { key: "mlo", label: all ? "MLO licences" : "My licences" }, { key: "training", label: all ? "Training & certifications" : "My training" },
    ...(all ? [{ key: "exceptions", label: "Exceptions" }] : []), ...(can(user, "compliance.manage") ? [{ key: "requirements", label: "Training requirements" }] : []),
  ];
  const tab = tabs.find((t) => t.key === first(sp.tab))?.key ?? tabs[0].key;
  const d = await run(async (db) => ({
    l: await lookups(db),
    metrics: all ? await loadMetrics(db, user, "compliance") : [],
    company: all ? await listResource(db, "company_licences") : [],
    mlo: await listResource(db, "mlo_licences"),
    training: await listResource(db, "training_records"),
    exceptions: all ? await listResource(db, "compliance_exceptions") : [],
    requirements: all ? await listResource(db, "training_requirements") : [],
    ...(await db.query("select (value #>> '{}')::int as win, current_date::text as today, (current_date + (value #>> '{}')::int)::text as lim from settings where key = 'compliance.deadline_window_days'")).rows[0] as { win: number; today: string; lim: string },
  }));
  const create = can(user, "compliance.create"), edit = can(user, "compliance.edit");
  const archive: RowAction[] = can(user, "compliance.archive") ? [{ label: "Archive", variant: "danger", method: "DELETE", url: "", confirm: "Archive this record? It is retained with its history but removed from active lists.", success: "Record archived." }] : [];
  const arch = (res: string) => archive.map((a) => ({ ...a, url: `/api/r/${res}/{id}` }));
  const companyFields: FieldDef[] = [
    { name: "state", label: "State", required: true, placeholder: "TX" }, { name: "licence_type", label: "Licence type", required: true }, { name: "licence_number", label: "Licence number" },
    { name: "status", label: "Status", type: "select", options: LICENCE_STATUS, required: true }, { name: "issued_on", label: "Issued on", type: "date" }, { name: "renewal_due_on", label: "Renewal due on", type: "date" },
    { name: "owner_user_id", label: "Responsible owner", type: "select", options: d.l.users }, { name: "notes", label: "Notes", type: "textarea" },
  ];
  const exceptionFields: FieldDef[] = [
    { name: "title", label: "Title", required: true, wide: true }, { name: "description", label: "Description", type: "textarea" },
    { name: "severity", label: "Severity", type: "select", options: opts(["low", "medium", "high"]), required: true }, { name: "status", label: "Status", type: "select", options: opts(["open", "in_progress", "resolved"]), required: true },
    { name: "owner_user_id", label: "Responsible owner", type: "select", options: d.l.users }, { name: "related_employee_id", label: "Related employee", type: "select", options: d.l.employees }, { name: "due_on", label: "Due on", type: "date" },
  ];
  const withEmp = (f: FieldDef[]): FieldDef[] => [{ name: "employee_id", label: "Employee", type: "select", options: d.l.employees, required: true, wide: true, createOnly: true }, ...f];
  const today = d.today, limit = d.lim;
  const deadlines = [
    ...d.company.filter((r) => r.renewal_due_on && r.status === "active" && String(r.renewal_due_on) <= limit).map((r) => ({ id: "c" + r.id, kind: "Company licence renewal", subject: `${r.state} ${r.licence_type}`, due: r.renewal_due_on, owner: r.owner_name })),
    ...d.mlo.filter((r) => r.renewal_due_on && r.status === "active" && String(r.renewal_due_on) <= limit).map((r) => ({ id: "m" + r.id, kind: "MLO licence renewal", subject: `${r.employee_name} — ${r.state}`, due: r.renewal_due_on, owner: null })),
    ...d.training.filter((r) => ["required", "in_progress", "expired"].includes(String(r.status))).map((r) => ({ id: "t" + r.id, kind: "Training outstanding", subject: `${r.employee_name} — ${r.name}`, due: r.due_on, owner: null })),
    ...d.mlo.filter((r) => r.status === "active" && !r.licence_number).map((r) => ({ id: "g" + r.id, kind: "Missing licence number", subject: `${r.employee_name} — ${r.state}`, due: null, owner: null })),
    ...d.company.filter((r) => !r.owner_user_id).map((r) => ({ id: "o" + r.id, kind: "No responsible owner", subject: `${r.state} ${r.licence_type}`, due: null, owner: null })),
  ].map((x) => ({ ...x, flag: x.due && String(x.due) < today ? "overdue" : "" }));
  return (
    <>
      <PageHead title={all ? "Compliance & Licensing" : "My licences & training"} description={all ? "Company licences and individual MLO licences are tracked separately. No regulatory deadline is assumed — only dates entered here are shown." : "Your own licence and training records."} />
      <div className="stack">
        <Synthetic />
        <MetricStrip metrics={d.metrics} label="Licensing and compliance overview" />
        <Tabs base="/compliance" tabs={tabs} current={tab} />
        {tab === "deadlines" && <DataTable rows={deadlines} columns={[{ key: "kind", label: "Item" }, { key: "subject", label: "Subject" }, { key: "due", label: "Due", type: "date" }, { key: "owner", label: "Owner", hideSm: true }, { key: "flag", label: "Flag", type: "badge" }]}
          filters={[{ key: "kind", label: "Items" }]} empty={`No renewals due within ${d.win} days, outstanding training or missing information.`} />}
        {tab === "company" && <>
          {create && <div><FormButton label="Add company licence" variant="primary" spec={{ title: "Add company licence", url: "/api/r/company_licences", fields: companyFields, success: "Company licence recorded." }} initial={{ status: "pending" }} /></div>}
          <DataTable rows={d.company} columns={[{ key: "state", label: "State" }, { key: "licence_type", label: "Type" }, { key: "licence_number", label: "Number", hideSm: true }, { key: "status", label: "Status", type: "badge" }, { key: "renewal_due_on", label: "Renewal due", type: "date" }, { key: "owner_name", label: "Owner", hideSm: true }]}
            filters={[{ key: "status", label: "Statuses" }]} edit={edit ? { spec: { title: "Edit company licence", fields: companyFields }, url: "/api/r/company_licences/{id}" } : undefined} actions={arch("company_licences")} exportHref={can(user, "compliance.export") ? "/api/export/company_licences" : undefined} />
        </>}
        {tab === "mlo" && <>
          {create && <div><FormButton label="Add MLO licence" variant="primary" spec={{ title: "Add MLO licence", url: "/api/r/mlo_licences", fields: withEmp(licenceFields).map((f) => (f.name === "employee_id" ? { ...f, options: d.l.mlos } : f)), success: "MLO licence recorded." }} initial={{ status: "not_started", sponsorship_status: "not_requested", licence_type: "MLO" }} /></div>}
          <DataTable rows={d.mlo} columns={[{ key: "employee_name", label: "Employee", href: "/employees/{employee_id}" }, { key: "employee_code", label: "Employee ID", hideSm: true }, { key: "state", label: "State" }, { key: "licence_number", label: "Number", hideSm: true }, { key: "status", label: "Status", type: "badge" }, { key: "sponsorship_status", label: "Sponsorship", type: "badge" }, { key: "renewal_due_on", label: "Renewal due", type: "date" }]}
            filters={[{ key: "status", label: "Statuses" }, { key: "state", label: "States" }]} edit={edit ? { spec: { title: "Edit MLO licence", fields: licenceFields }, url: "/api/r/mlo_licences/{id}" } : undefined} actions={arch("mlo_licences")} exportHref={can(user, "compliance.export") ? "/api/export/mlo_licences" : undefined} empty="No licence records." />
        </>}
        {tab === "training" && <>
          {create && <div><FormButton label="Add training record" variant="primary" spec={{ title: "Add training record", url: "/api/r/training_records", fields: withEmp(trainingFields), success: "Training record added." }} initial={{ status: "required" }} /></div>}
          <DataTable rows={d.training} columns={[{ key: "employee_name", label: "Employee", href: "/employees/{employee_id}" }, { key: "name", label: "Training" }, { key: "status", label: "Status", type: "badge" }, { key: "due_on", label: "Due", type: "date" }, { key: "completed_on", label: "Completed", type: "date", hideSm: true }, { key: "expires_on", label: "Expires", type: "date", hideSm: true }]}
            filters={[{ key: "status", label: "Statuses" }, { key: "name", label: "Trainings" }]} edit={edit ? { spec: { title: "Edit training record", fields: trainingFields }, url: "/api/r/training_records/{id}" } : undefined} actions={arch("training_records")} exportHref={can(user, "compliance.export") ? "/api/export/training_records" : undefined} empty="No training records." />
        </>}
        {tab === "exceptions" && <>
          {create && <div><FormButton label="Record exception" variant="primary" spec={{ title: "Record compliance exception", url: "/api/r/compliance_exceptions", fields: exceptionFields, success: "Exception recorded." }} initial={{ severity: "medium", status: "open" }} /></div>}
          <DataTable rows={d.exceptions} columns={[{ key: "title", label: "Exception" }, { key: "severity", label: "Severity", type: "badge" }, { key: "status", label: "Status", type: "badge" }, { key: "owner_name", label: "Owner", hideSm: true }, { key: "employee_name", label: "Employee", hideSm: true }, { key: "due_on", label: "Due", type: "date" }]}
            filters={[{ key: "status", label: "Statuses" }]} edit={edit ? { spec: { title: "Edit exception", fields: exceptionFields }, url: "/api/r/compliance_exceptions/{id}" } : undefined} actions={arch("compliance_exceptions")} empty="No compliance exceptions recorded." />
        </>}
        {tab === "requirements" && <>
          <div className="notice warn"><b>Pending configuration.</b> Which trainings apply to which employee types is a business rule to be confirmed. New employees receive a training record for each active requirement that applies to their Employee Type. Nothing is assigned to Partners / Founders or Admins until confirmed.</div>
          <div><FormButton label="Add requirement" variant="primary" spec={{ title: "Add training requirement", url: "/api/r/training_requirements", fields: reqFields(d.l.allTypes), success: "Requirement added. It applies to employees created from now on." }} initial={{ is_active: true, config_status: "pending_configuration", applies_to_types: [] }} /></div>
          <DataTable rows={d.requirements.map((r) => ({ ...r, applies_to_names: (r.applies_to_types as string[]).map((k) => d.l.allTypes.find((t) => t.value === k)?.label ?? k) }))} columns={[{ key: "name", label: "Requirement" }, { key: "applies_to_names", label: "Applies to employee types", type: "list" }, { key: "is_active", label: "Active", type: "bool" }, { key: "config_status", label: "Rule status", type: "badge" }]}
            edit={{ spec: { title: "Edit training requirement", fields: reqFields(d.l.allTypes) }, url: "/api/r/training_requirements/{id}" }} />
        </>}
      </div>
    </>
  );
}
const reqFields = (types: { value: string; label: string }[]): FieldDef[] => [
  { name: "name", label: "Training name", required: true, wide: true }, { name: "applies_to_types", label: "Applies to employee types", type: "multi", options: types, help: "Only tick a type once this requirement is confirmed for it." },
  { name: "config_status", label: "Rule status", type: "select", options: opts(["pending_configuration", "confirmed"]), required: true }, { name: "is_active", label: "Active", type: "checkbox" },
];
