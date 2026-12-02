import { pageCtx, lookups, first, opts, type Search } from "@/lib/page";
import { can } from "@/lib/permissions";
import { listResource } from "@/lib/resources";
import { MetricStrip, loadMetrics } from "@/components/metrics";
import { PageHead, Tabs, Denied, Synthetic, Pending } from "@/components/page";
import { DataTable, FormButton, type FieldDef } from "@/components/ui";
import { ConvertLead } from "./convert";

export const metadata = { title: "Mortgage Operations" };

export default async function Mortgage({ searchParams }: { searchParams: Search }) {
  const { user, run } = await pageCtx();
  if (!can(user, "mortgage.view")) return <Denied what="mortgage operations" />;
  const sp = await searchParams;
  const tabs = [{ key: "leads", label: "Leads" }, { key: "loans", label: "Loan pipeline" }, { key: "lenders", label: "Lender reference" }, { key: "report", label: "Operational report" }];
  const tab = tabs.find((t) => t.key === first(sp.tab))?.key ?? "leads";
  const d = await run(async (db) => ({ l: await lookups(db), metrics: await loadMetrics(db, user, "mortgage"), leads: await listResource(db, "leads"), loans: await listResource(db, "loans"), lenders: await listResource(db, "lenders") }));
  const all = can(user, "mortgage.view_all"), create = can(user, "mortgage.create"), edit = can(user, "mortgage.edit");
  const lenderOpts = d.lenders.map((x) => ({ value: x.id, label: String(x.name) }));
  const mloField: FieldDef[] = all ? [{ name: "assigned_mlo_id", label: "Assigned MLO", type: "select", options: d.l.mlos }] : [];
  const leadFields: FieldDef[] = [
    { name: "contact_label", label: "Working label", required: true, help: "A non-identifying label. Borrower details stay in ARIVE." }, { name: "source", label: "Source" },
    { name: "status", label: "Status", type: "select", options: opts(["new", "contacted", "qualified", "closed_lost"]), required: true }, ...mloField,
    { name: "arive_ref", label: "ARIVE reference" }, { name: "notes", label: "Notes", type: "textarea", help: "Do not record borrower personal or financial information." },
  ];
  const loanFields: FieldDef[] = [
    ...mloField, ...(all ? [{ name: "processor_id", label: "Assigned processor", type: "select" as const, options: d.l.processors }] : []),
    { name: "lender_id", label: "Lender", type: "select", options: lenderOpts }, { name: "channel", label: "Channel", type: "select", options: opts(["wholesale", "correspondent"]), required: true },
    { name: "milestone", label: "Milestone", type: "select", options: d.l.milestones, required: true }, { name: "funding_status", label: "Funding status", type: "select", options: opts(["not_funded", "scheduled", "funded", "cancelled"]), required: true },
    { name: "arive_ref", label: "ARIVE reference" }, { name: "notes", label: "Notes", type: "textarea" },
  ];
  const lenderFields: FieldDef[] = [
    { name: "name", label: "Lender name", required: true }, { name: "channel", label: "Channel", type: "select", options: opts(["wholesale", "correspondent", "warehouse"]), required: true },
    { name: "status", label: "Status", type: "select", options: opts(["prospect", "active", "inactive"]), required: true }, { name: "reference_notes", label: "Reference notes", type: "textarea" },
  ];
  const count = (rows: Record<string, unknown>[], key: string) => Object.entries(rows.reduce<Record<string, number>>((m, r) => { const k = String(r[key] ?? "—"); m[k] = (m[k] ?? 0) + 1; return m; }, {})).map(([k, n]) => ({ id: key + k, group: k, count: n }));
  return (
    <>
      <PageHead title="Mortgage Operations" description="Operational tracking alongside ARIVE. ARIVE remains the authoritative system for loan and borrower information; this module holds assignments, milestones and references only." />
      <div className="stack">
        <Synthetic />
        {!all && <div className="notice info">You see only the leads and loans assigned to you.</div>}
        <MetricStrip metrics={d.metrics} label="Pipeline overview" />
        <Tabs base="/mortgage" tabs={tabs} current={tab} />
        {tab === "leads" && <>
          {create && <div><FormButton label="Add lead" variant="primary" spec={{ title: "Add lead", url: "/api/r/leads", fields: leadFields, success: "Lead created." }} initial={{ status: "new", ...(all ? {} : { assigned_mlo_id: user.employeeId }) }} /></div>}
          <DataTable rows={d.leads} columns={[{ key: "lead_code", label: "Lead ID" }, { key: "contact_label", label: "Label" }, { key: "source", label: "Source", hideSm: true }, { key: "mlo_name", label: "MLO", hideSm: true }, { key: "status", label: "Status", type: "badge" }, { key: "loan_code", label: "Loan ID" }, { key: "created_at", label: "Created", type: "datetime", hideSm: true }]}
            filters={[{ key: "status", label: "Statuses" }]} edit={edit ? { spec: { title: "Edit lead", fields: leadFields }, url: "/api/r/leads/{id}" } : undefined}
            empty="No leads yet." />
          {create && <ConvertLead leads={d.leads.filter((x) => x.status === "qualified").map((x) => ({ id: x.id, version: x.version, label: `${x.lead_code} — ${x.contact_label}` }))} processors={d.l.processors} lenders={lenderOpts} />}
        </>}
        {tab === "loans" && <>
          <Pending>Milestone labels are placeholders until the ARIVE milestone list is confirmed. No processing or underwriting rules are implemented.</Pending>
          <DataTable rows={d.loans} columns={[{ key: "loan_code", label: "Loan ID" }, { key: "lead_code", label: "From lead", hideSm: true }, { key: "contact_label", label: "Label", hideSm: true }, { key: "mlo_name", label: "MLO" }, { key: "processor_name", label: "Processor", hideSm: true }, { key: "lender_name", label: "Lender", hideSm: true }, { key: "channel", label: "Channel", type: "badge", hideSm: true }, { key: "milestone", label: "Milestone", type: "badge" }, { key: "funding_status", label: "Funding", type: "badge" }]}
            filters={[{ key: "milestone", label: "Milestones" }, { key: "funding_status", label: "Funding statuses" }, { key: "channel", label: "Channels" }]} edit={edit ? { spec: { title: "Update loan", fields: loanFields }, url: "/api/r/loans/{id}" } : undefined}
            empty="Loans are created by converting a qualified lead." />
        </>}
        {tab === "lenders" && <>
          {all && create && <div><FormButton label="Add lender" variant="primary" spec={{ title: "Add lender", url: "/api/r/lenders", fields: lenderFields, success: "Lender added." }} initial={{ channel: "wholesale", status: "active" }} /></div>}
          <DataTable rows={d.lenders} columns={[{ key: "name", label: "Lender" }, { key: "channel", label: "Channel", type: "badge" }, { key: "status", label: "Status", type: "badge" }, { key: "reference_notes", label: "Reference notes", hideSm: true }]}
            edit={all && edit ? { spec: { title: "Edit lender", fields: lenderFields }, url: "/api/r/lenders/{id}" } : undefined} empty="No lenders recorded." />
        </>}
        {tab === "report" && <div className="grid cols-3">
          {[["Leads by status", count(d.leads, "status")], ["Loans by milestone", count(d.loans, "milestone")], ["Loans by funding status", count(d.loans, "funding_status")], ["Loans by MLO", count(d.loans, "mlo_name")], ["Loans by channel", count(d.loans, "channel")]].map(([title, rows]) => (
            <section className="card" key={title as string}><h3>{title as string}</h3>
              {(rows as { id: string; group: string; count: number }[]).length === 0 ? <p className="muted">No records.</p> : <ul className="list">{(rows as { id: string; group: string; count: number }[]).map((r) => <li key={r.id}><span style={{ textTransform: "capitalize" }}>{r.group.replace(/_/g, " ")}</span><b>{r.count}</b></li>)}</ul>}
            </section>
          ))}
        </div>}
      </div>
    </>
  );
}
