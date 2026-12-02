import { pageCtx, lookups, first, opts, type Search } from "@/lib/page";
import { can } from "@/lib/permissions";
import { listResource } from "@/lib/resources";
import { MetricStrip, loadMetrics } from "@/components/metrics";
import { PageHead, Tabs, Denied, Synthetic } from "@/components/page";
import { DataTable, FormButton, type FieldDef, type RowAction } from "@/components/ui";

export const metadata = { title: "Cybersecurity" };

export default async function Security({ searchParams }: { searchParams: Search }) {
  const { user, run } = await pageCtx();
  if (!can(user, "security.view")) return <Denied what="cybersecurity administration" />;
  const sp = await searchParams;
  const tabs = [{ key: "devices", label: "Device inventory" }, { key: "exceptions", label: "Security exceptions" }, { key: "backups", label: "Backup & recovery" }];
  const tab = tabs.find((t) => t.key === first(sp.tab))?.key ?? "devices";
  const d = await run(async (db) => ({ l: await lookups(db), metrics: await loadMetrics(db, user, "security"), devices: await listResource(db, "devices"), exceptions: await listResource(db, "security_exceptions"), backups: await listResource(db, "backup_records") }));
  const create = can(user, "security.create"), edit = can(user, "security.edit");
  const archive = (res: string): RowAction[] => can(user, "security.archive") ? [{ label: "Archive", variant: "danger", method: "DELETE", url: `/api/r/${res}/{id}`, confirm: "Archive this record?", success: "Record archived." }] : [];
  const deviceFields: FieldDef[] = [
    { name: "asset_tag", label: "Asset tag", required: true }, { name: "device_type", label: "Type", type: "select", options: opts(["laptop", "desktop", "phone", "tablet", "other"]), required: true },
    { name: "platform", label: "Platform", placeholder: "macOS, Windows, iOS…" }, { name: "assigned_employee_id", label: "Assigned to", type: "select", options: d.l.employees },
    { name: "status", label: "Status", type: "select", options: opts(["in_stock", "in_use", "retired", "lost"]), required: true },
    { name: "management_status", label: "Management status", type: "select", options: opts(["not_verified", "enrolled", "not_enrolled"]), required: true, help: "Recorded manually. Not read from Intune or Apple device management." },
    { name: "notes", label: "Notes", type: "textarea" },
  ];
  const excFields: FieldDef[] = [
    { name: "title", label: "Title", required: true, wide: true }, { name: "description", label: "Description", type: "textarea", help: "Never record passwords, keys or recovery codes here." },
    { name: "severity", label: "Severity", type: "select", options: opts(["low", "medium", "high"]), required: true }, { name: "status", label: "Status", type: "select", options: opts(["open", "accepted", "remediated"]), required: true },
    { name: "owner_user_id", label: "Owner", type: "select", options: d.l.users }, { name: "review_on", label: "Review on", type: "date" },
  ];
  const backupFields: FieldDef[] = [
    { name: "system_name", label: "System", required: true }, { name: "backup_type", label: "Record type", type: "select", options: [{ value: "backup", label: "Backup" }, { value: "restore_test", label: "Restore test" }], required: true },
    { name: "performed_on", label: "Performed on", type: "date", required: true }, { name: "result", label: "Result", type: "select", options: opts(["success", "failed", "partial"]), required: true },
    { name: "verified_by_user_id", label: "Verified by", type: "select", options: d.l.users }, { name: "notes", label: "Notes", type: "textarea" },
  ];
  return (
    <>
      <PageHead title="Cybersecurity" description="Administrative records that support the Key2Nest Information Security Policy. These are manually maintained records, not live security telemetry." />
      <div className="stack">
        <div className="notice warn"><b>Not verified.</b> Google Workspace security, Apple device management, Microsoft Intune and Bitdefender GravityZone are <b>not connected</b>. Nothing on this page proves that an external security control is in place.</div>
        <Synthetic />
        <MetricStrip metrics={d.metrics} label="Recorded security items" />
        <Tabs base="/admin/security" tabs={tabs} current={tab} />
        {tab === "devices" && <>
          {create && <div><FormButton label="Add device" variant="primary" spec={{ title: "Add device", url: "/api/r/devices", fields: deviceFields, success: "Device recorded." }} initial={{ status: "in_use", management_status: "not_verified", device_type: "laptop" }} /></div>}
          <DataTable rows={d.devices} columns={[{ key: "asset_tag", label: "Asset tag" }, { key: "device_type", label: "Type", type: "badge" }, { key: "platform", label: "Platform", hideSm: true }, { key: "employee_name", label: "Assigned to" }, { key: "status", label: "Status", type: "badge" }, { key: "management_status", label: "Management", type: "badge" }]}
            filters={[{ key: "status", label: "Statuses" }, { key: "management_status", label: "Management statuses" }]} edit={edit ? { spec: { title: "Edit device", fields: deviceFields }, url: "/api/r/devices/{id}" } : undefined} actions={archive("devices")} empty="No devices recorded." />
        </>}
        {tab === "exceptions" && <>
          {create && <div><FormButton label="Record exception" variant="primary" spec={{ title: "Record security exception", url: "/api/r/security_exceptions", fields: excFields, success: "Security exception recorded." }} initial={{ severity: "medium", status: "open" }} /></div>}
          <DataTable rows={d.exceptions} columns={[{ key: "title", label: "Exception" }, { key: "severity", label: "Severity", type: "badge" }, { key: "status", label: "Status", type: "badge" }, { key: "owner_name", label: "Owner", hideSm: true }, { key: "review_on", label: "Review on", type: "date" }]}
            filters={[{ key: "status", label: "Statuses" }]} edit={edit ? { spec: { title: "Edit security exception", fields: excFields }, url: "/api/r/security_exceptions/{id}" } : undefined} actions={archive("security_exceptions")} empty="No security exceptions recorded." />
        </>}
        {tab === "backups" && <>
          <div className="notice info">Backup status is shown only from records entered here after someone has verified the backup or restore test. The portal does not run or monitor backups.</div>
          {create && <div><FormButton label="Record backup / restore test" variant="primary" spec={{ title: "Record backup or restore test", url: "/api/r/backup_records", fields: backupFields, success: "Record added." }} initial={{ backup_type: "backup", result: "success" }} /></div>}
          <DataTable rows={d.backups} columns={[{ key: "system_name", label: "System" }, { key: "backup_type", label: "Type", type: "badge" }, { key: "performed_on", label: "Performed", type: "date" }, { key: "result", label: "Result", type: "badge" }, { key: "verified_by_name", label: "Verified by", hideSm: true }, { key: "notes", label: "Notes", hideSm: true }]}
            edit={edit ? { spec: { title: "Edit record", fields: backupFields }, url: "/api/r/backup_records/{id}" } : undefined} actions={archive("backup_records")} empty="No backup or restore test has been recorded." />
        </>}
      </div>
    </>
  );
}
