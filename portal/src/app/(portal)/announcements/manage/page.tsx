import { pageCtx, lookups, first, type Search } from "@/lib/page";
import { can } from "@/lib/permissions";
import { manageList } from "@/lib/services/announcements";
import { announcementFields } from "@/lib/announce-fields";
import { PageHead, Denied } from "@/components/page";
import { DataTable, FormButton } from "@/components/ui";

export const metadata = { title: "Manage announcements" };

export default async function Manage({ searchParams }: { searchParams: Search }) {
  const { user, run } = await pageCtx();
  if (!can(user, "announcements.create") && !can(user, "announcements.approve")) return <Denied what="announcement management" />;
  const sp = await searchParams;
  const [rows, l] = await run(async (db) => [await manageList(db), await lookups(db)] as const);
  return (
    <>
      <PageHead title="Manage announcements" crumbs={[{ label: "Announcements", href: "/announcements" }]}
        description="Drafts, items in review, scheduled and published announcements. Publishing records a notification in the local test outbox; no email or chat message is sent."
        actions={can(user, "announcements.create") && <FormButton label="New announcement" variant="primary" defaultOpen={first(sp.new) === "1"} spec={{ title: "New announcement", url: "/api/announcements", fields: announcementFields(l.departments), success: "Draft announcement created.", redirect: "/announcements/{id}" }} initial={{ audience: "company" }} />} />
      <DataTable rows={rows.map((r) => ({ ...r, audience_label: r.audience === "company" ? "Company-wide" : r.audience_department }))}
        columns={[
          { key: "title", label: "Title", href: "/announcements/{id}" }, { key: "audience_label", label: "Audience", hideSm: true }, { key: "effective_status", label: "Status", type: "badge" },
          { key: "is_important", label: "Important", type: "bool", hideSm: true }, { key: "publish_at", label: "Scheduled", type: "datetime", hideSm: true },
          { key: "ack_count", label: "Acks", hideSm: true }, { key: "author_name", label: "Author", hideSm: true }, { key: "created_at", label: "Created", type: "datetime" },
        ]}
        searchKeys={["title", "author_name"]} filters={[{ key: "effective_status", label: "Statuses" }]}
        actions={[
          { label: "Submit", url: "/api/announcements/{id}/action", body: { action: "submit" }, withVersion: true, showIf: { key: "status", in: ["draft"] }, success: "Submitted for approval." },
          ...(can(user, "announcements.approve") ? [{ label: "Approve", variant: "primary", url: "/api/announcements/{id}/action", body: { action: "approve" }, withVersion: true, showIf: { key: "status", in: ["in_review"] }, success: "Announcement approved." }] : []),
        ]} empty="Create the first announcement." />
    </>
  );
}
