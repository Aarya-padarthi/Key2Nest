import { pageCtx, first, type Search } from "@/lib/page";
import { can } from "@/lib/permissions";
import { listIntegrations, listOutbox, listSettings, systemHealth } from "@/lib/services/admin";
import { PageHead, Tabs, Denied } from "@/components/page";
import { ActionButton, Badge, DataTable } from "@/components/ui";
import { SettingRow } from "./setting-row";

export const metadata = { title: "System & Integrations" };

export default async function System({ searchParams }: { searchParams: Search }) {
  const { user, run } = await pageCtx();
  if (!can(user, "admin.view")) return <Denied what="system administration" />;
  const sp = await searchParams;
  const tabs = [{ key: "integrations", label: "Integration status" }, { key: "settings", label: "Configuration" }, { key: "outbox", label: "Notification outbox" }, { key: "health", label: "System health" }];
  const tab = tabs.find((t) => t.key === first(sp.tab))?.key ?? "integrations";
  const d = await run(async (db) => ({ integrations: await listIntegrations(db), settings: await listSettings(db), outbox: await listOutbox(db), health: await systemHealth(db) }));
  const manage = can(user, "admin.manage");
  const notif = d.integrations.find((i) => i.key === "notifications_email");
  return (
    <>
      <PageHead title="System & integrations" crumbs={[{ label: "Admin", href: "/admin" }]} description="Actual connection state of every integration. Nothing is reported as connected unless it is." />
      <Tabs base="/admin/system" tabs={tabs} current={tab} />
      <div className="stack">
        {tab === "integrations" && <>
          <div className="notice info">No production system is connected to this portal. Items marked <b>not connected</b> are interface definitions awaiting separate authorisation.</div>
          <div className="card flush"><div className="table-wrap"><table>
            <thead><tr><th>Integration</th><th>Purpose</th><th>Status</th><th>Detail</th></tr></thead>
            <tbody>{d.integrations.map((i) => <tr key={i.key}><td><b>{i.name}</b></td><td>{i.purpose}</td><td><Badge value={i.status} /></td><td className="small">{i.detail}</td></tr>)}</tbody>
          </table></div></div>
          {manage && notif && (
            <section className="card"><h3>Rehearse a notification outage</h3>
              <p className="small muted">Switch the test notification adapter into a failing state to confirm that failures are reported honestly and can be retried from the outbox.</p>
              {notif.status === "test_adapter"
                ? <ActionButton spec={{ label: "Simulate adapter outage", variant: "danger", method: "PATCH", url: "/api/admin/integrations/notifications_email", body: { status: "error" }, success: "Notification adapter is now failing." }} />
                : <ActionButton spec={{ label: "Restore test adapter", variant: "primary", method: "PATCH", url: "/api/admin/integrations/notifications_email", body: { status: "test_adapter" }, success: "Notification adapter restored." }} />}
            </section>
          )}
        </>}
        {tab === "settings" && <section className="card">
          <h2>Configuration</h2>
          {!manage && <div className="notice info" style={{ marginBottom: 10 }}>Read-only: your role cannot change configuration.</div>}
          {d.settings.map((s) => <SettingRow key={s.key} s={s} editable={manage} />)}
        </section>}
        {tab === "outbox" && <>
          <div className="notice info">Local test outbox. These messages were <b>captured, not sent</b>: no email, WhatsApp or other external message leaves the portal.</div>
          <DataTable rows={d.outbox} columns={[{ key: "subject", label: "Subject" }, { key: "recipient", label: "Recipient", hideSm: true }, { key: "channel", label: "Channel", type: "badge", hideSm: true }, { key: "status", label: "Status", type: "badge" }, { key: "attempts", label: "Attempts" }, { key: "last_error", label: "Last error" }, { key: "created_at", label: "Created", type: "datetime", hideSm: true }]}
            filters={[{ key: "status", label: "Statuses" }]} actions={can(user, "admin.edit") ? [{ label: "Retry", url: "/api/admin/outbox/{id}/retry", showIf: { key: "status", in: ["failed", "queued"] }, success: "Retry attempted — check the status column." }] : []} empty="No notifications have been generated." />
        </>}
        {tab === "health" && <div className="metrics">
          <div className="metric"><b>{d.health.database.reachable ? "OK" : "Down"}</b><span>Database ({d.health.database.latency_ms} ms · PostgreSQL {d.health.database.version})</span></div>
          <div className="metric"><b style={{ fontSize: 18 }}>{d.health.migration ?? "—"}</b><span>Latest applied migration</span></div>
          <div className="metric"><b>{d.health.users ?? 0}</b><span>Active portal users</span></div>
          <div className="metric"><b>{d.health.sessions ?? 0}</b><span>Active sessions</span></div>
          <div className={`metric warn ${d.health.failed ? "nonzero" : ""}`}><b>{d.health.failed ?? 0}</b><span>Failed notifications awaiting retry</span></div>
        </div>}
      </div>
    </>
  );
}
