import { pageCtx, first, type Search } from "@/lib/page";
import { can } from "@/lib/permissions";
import { listAudit } from "@/lib/services/admin";
import { PageHead, Denied } from "@/components/page";
import { DataTable } from "@/components/ui";

export const metadata = { title: "Audit Log" };

export default async function Audit({ searchParams }: { searchParams: Search }) {
  const { user, run } = await pageCtx();
  if (!can(user, "audit.view")) return <Denied what="the audit log" />;
  const sp = await searchParams;
  const term = first(sp.q)?.trim();
  const rows = await run((db) => listAudit(db, { search: term, limit: 500 }));
  return (
    <>
      <PageHead title="Audit history" crumbs={[{ label: "Admin", href: "/admin" }]} description="Append-only record of sign-ins, denied access, and every business change. Entries cannot be edited or deleted from the portal. Confidential and financial values are recorded as “changed”, not in full." />
      <form className="row" role="search" action="/admin/audit" style={{ marginBottom: 12 }}>
        <input type="search" name="q" defaultValue={term ?? ""} placeholder="Search all audit entries (person, action, summary)…" aria-label="Search audit log" style={{ maxWidth: 420 }} />
        <button className="btn" type="submit">Search</button>
      </form>
      <DataTable rows={rows.map((r) => ({ ...r, detail: r.changes ? JSON.stringify(r.changes).slice(0, 160) : "" }))}
        columns={[{ key: "at", label: "When", type: "datetime" }, { key: "actor_label", label: "Who" }, { key: "action", label: "Action", type: "badge" }, { key: "entity_type", label: "Record type", hideSm: true }, { key: "summary", label: "Summary" }, { key: "detail", label: "Changes", hideSm: true }]}
        searchKeys={["actor_label", "action", "summary", "entity_type"]} filters={[{ key: "entity_type", label: "Record types" }, { key: "action", label: "Actions" }]}
        exportHref={can(user, "audit.export") ? "/api/export/audit" : undefined} empty="No audit entries." />
      <p className="small muted" style={{ marginTop: 8 }}>Showing the most recent {rows.length} entries{term ? ` matching “${term}”` : ""}.</p>
    </>
  );
}
