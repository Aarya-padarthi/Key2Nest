import { pageCtx, lookups, first, opts, type Search } from "@/lib/page";
import { can } from "@/lib/permissions";
import { q } from "@/lib/db";
import { fmt } from "@/lib/format";
import { listResource } from "@/lib/resources";
import { listDocuments } from "@/lib/services/documents";
import { MetricStrip, loadMetrics } from "@/components/metrics";
import { PageHead, Tabs, Denied, Synthetic, Pending } from "@/components/page";
import { DataTable, FormButton, type FieldDef, type RowAction } from "@/components/ui";

export const metadata = { title: "Finance & Accounting" };
type Sum = { dimension: string; label: string; records: number; total_cents: number };

export default async function Finance({ searchParams }: { searchParams: Search }) {
  const { user, run } = await pageCtx();
  if (!can(user, "finance.view")) return <Denied what="finance and accounting" />;
  const sp = await searchParams;
  const individual = can(user, "finance.view_all");
  // Management-level information first. Individual compensation appears only with separate authorisation.
  const tabs = [{ key: "summary", label: "Management summary" }, { key: "reconciliation", label: "Reconciliation" }, ...(individual ? [{ key: "compensation", label: "Individual compensation, incentives & fees" }] : [])];
  const tab = tabs.find((t) => t.key === first(sp.tab))?.key ?? "summary";
  const d = await run(async (db) => ({
    l: await lookups(db), metrics: await loadMetrics(db, user, "finance"),
    summary: await q<Sum>(db, "select dimension, label, records, total_cents from finance_summary()"),
    comp: individual ? await listResource(db, "compensation_records") : [], recon: await listResource(db, "reconciliation_items"),
    loans: can(user, "mortgage.view") ? await listResource(db, "loans") : [], docs: can(user, "documents.view") ? await listDocuments(db) : [],
  }));
  const create = can(user, "finance.create"), edit = can(user, "finance.edit");
  const archive = (res: string): RowAction[] => can(user, "finance.archive") ? [{ label: "Archive", variant: "danger", method: "DELETE", url: `/api/r/${res}/{id}`, confirm: "Archive this financial record? It is retained with its history.", success: "Record archived." }] : [];
  const compFields: FieldDef[] = [
    { name: "employee_id", label: "Employee", type: "select", options: d.l.employees, required: true, createOnly: true },
    { name: "record_type", label: "Type", type: "select", options: opts(["mlo_compensation", "incentive", "processing_fee"]), required: true },
    { name: "period", label: "Period", required: true, placeholder: "2026-12", help: "YYYY-MM" }, { name: "loan_id", label: "Related loan", type: "select", options: d.loans.map((x) => ({ value: x.id, label: String(x.loan_code) })) },
    { name: "amount_cents", label: "Amount (USD)", type: "money", required: true, help: "Entered manually. The portal performs no compensation calculation." },
    { name: "payment_status", label: "Payment status", type: "select", options: opts(["pending", "approved", "paid", "on_hold"]), required: true }, { name: "notes", label: "Notes", type: "textarea" },
  ];
  const reconFields: FieldDef[] = [
    { name: "recon_type", label: "Type", type: "select", options: [{ value: "wire", label: "Wire reconciliation" }, { value: "mcr", label: "MCR reconciliation" }, { value: "accounting", label: "Accounting" }], required: true },
    { name: "period", label: "Period", required: true, placeholder: "2026-Q4", help: "YYYY-MM or YYYY-Q1" }, { name: "status", label: "Status", type: "select", options: opts(["open", "in_progress", "reconciled", "exception"]), required: true },
    { name: "document_id", label: "Supporting document", type: "select", options: d.docs.filter((x) => x.folder_path.startsWith("03_")).map((x) => ({ value: x.id, label: x.title })) }, { name: "notes", label: "Notes", type: "textarea" },
  ];
  const groups: [string, string][] = [["payment_status", "Entered amounts by payment status"], ["record_type", "Entered amounts by type"], ["period", "Entered amounts by period"]];
  return (
    <>
      <PageHead title="Finance & Accounting" eyebrow="Restricted" description={individual ? "Restricted records for authorised finance personnel." : "Management-level financial information. Individual compensation records are not shown without separate authorisation."} />
      <div className="stack">
        <Synthetic />
        <Pending>Compensation, incentive and fee <b>calculations are not implemented</b>: the existing financial workbooks and formulas have not been validated. Amounts are entered manually; totals are simple sums of entered records, not validated accounting results.</Pending>
        <MetricStrip metrics={d.metrics} label="Finance overview" />
        <Tabs base="/finance" tabs={tabs} current={tab} />
        {tab === "summary" && <div className="grid cols-3">
          {groups.map(([dim, title]) => {
            const rows = d.summary.filter((s) => s.dimension === dim);
            return (
              <section className="card" key={dim}><h3>{title}</h3><p className="small muted">Totals only — no individual records.</p>
                {rows.length === 0 ? <p className="muted">No records.</p> : <ul className="list">{rows.map((r) => <li key={r.label}><span style={{ textTransform: "capitalize" }}>{r.label.replace(/_/g, " ")} <span className="muted small">({r.records})</span></span><b>{fmt("money", r.total_cents)}</b></li>)}</ul>}
              </section>
            );
          })}
        </div>}
        {tab === "reconciliation" && <>
          {create && <div><FormButton label="Add reconciliation item" variant="primary" spec={{ title: "Add reconciliation item", url: "/api/r/reconciliation_items", fields: reconFields, success: "Reconciliation item added." }} initial={{ status: "open", recon_type: "wire" }} /></div>}
          <DataTable rows={d.recon} columns={[{ key: "recon_type", label: "Type", type: "badge" }, { key: "period", label: "Period" }, { key: "status", label: "Status", type: "badge" }, { key: "document_title", label: "Supporting document", href: "/documents/{document_id}", hideSm: true }, { key: "notes", label: "Notes", hideSm: true }]}
            filters={[{ key: "recon_type", label: "Types" }, { key: "status", label: "Statuses" }]} edit={edit ? { spec: { title: "Edit reconciliation item", fields: reconFields }, url: "/api/r/reconciliation_items/{id}" } : undefined} actions={archive("reconciliation_items")} empty="No reconciliation items recorded." />
        </>}
        {tab === "compensation" && individual && <>
          {create && <div><FormButton label="Add record" variant="primary" spec={{ title: "Add compensation / fee record", url: "/api/r/compensation_records", fields: compFields, success: "Record added." }} initial={{ payment_status: "pending", record_type: "mlo_compensation" }} /></div>}
          <DataTable rows={d.comp} columns={[{ key: "employee_name", label: "Employee" }, { key: "record_type", label: "Type", type: "badge" }, { key: "period", label: "Period" }, { key: "loan_code", label: "Loan", hideSm: true }, { key: "amount_cents", label: "Amount", type: "money" }, { key: "payment_status", label: "Payment", type: "badge" }]}
            filters={[{ key: "record_type", label: "Types" }, { key: "payment_status", label: "Payment statuses" }, { key: "period", label: "Periods" }]} edit={edit ? { spec: { title: "Edit record", fields: compFields }, url: "/api/r/compensation_records/{id}" } : undefined}
            actions={archive("compensation_records")} exportHref={can(user, "finance.export") ? "/api/export/compensation_records" : undefined} empty="No compensation records entered." />
        </>}
      </div>
    </>
  );
}
