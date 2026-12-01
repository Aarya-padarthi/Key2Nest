import Link from "next/link";
import { notFound } from "next/navigation";
import { pageCtx, lookups } from "@/lib/page";
import { can } from "@/lib/permissions";
import { AppError } from "@/lib/errors";
import { getAnnouncement } from "@/lib/services/announcements";
import { listDocuments } from "@/lib/services/documents";
import { announcementFields } from "@/lib/announce-fields";
import { PageHead, Denied } from "@/components/page";
import { ActionButton, Badge, FormButton } from "@/components/ui";
import { fmt } from "@/lib/format";

export const metadata = { title: "Announcement" };

export default async function AnnouncementPage({ params }: { params: Promise<{ id: string }> }) {
  const { user, run } = await pageCtx();
  if (!can(user, "announcements.view")) return <Denied what="announcements" />;
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const [a, docs, l] = await run(async (db) => [await getAnnouncement(db, id), can(user, "documents.view") ? await listDocuments(db, { entity: { type: "announcement", id } }) : [], await lookups(db)] as const)
    .catch((e) => { if (e instanceof AppError && e.status === 404) notFound(); throw e; });
  const own = a.created_by === user.id && can(user, "announcements.create");
  const act = (action: string) => ({ url: `/api/announcements/${a.id}/action`, body: { action, version: a.version } });
  const live = a.effective_status === "published";
  return (
    <>
      <PageHead title={a.title} crumbs={[{ label: "Announcements", href: "/announcements" }]}
        actions={<>
          {!live && <Badge value={a.status} />}
          {a.status === "draft" && (own || can(user, "announcements.edit")) && <FormButton label="Edit" spec={{ title: "Edit announcement", url: `/api/announcements/${a.id}`, method: "PATCH", extra: { version: a.version }, fields: announcementFields(l.departments), success: "Announcement updated." }} initial={a} />}
          {a.status === "draft" && (own || can(user, "announcements.edit")) && <ActionButton spec={{ label: "Submit for approval", variant: "primary", ...act("submit"), success: "Submitted for approval." }} />}
          {a.status === "in_review" && can(user, "announcements.approve") && <ActionButton spec={{ label: "Approve", variant: "primary", ...act("approve"), success: "Announcement approved." }} />}
          {a.status === "in_review" && can(user, "announcements.approve") && <ActionButton spec={{ label: "Return to draft", ...act("reject"), success: "Returned to draft." }} />}
          {a.status !== "archived" && (can(user, "announcements.archive") || can(user, "announcements.approve")) && <ActionButton spec={{ label: "Archive", variant: "danger", ...act("archive"), confirm: "Archive this announcement? It will no longer be shown to staff.", success: "Announcement archived.", redirect: "/announcements/manage" }} />}
        </>} />
      <div className="grid cols-main">
        <article className="card">
          <div className="row small muted" style={{ marginBottom: 10 }}>
            {a.is_important && <span className="badge err">Important</span>}
            <span className="badge">{a.audience === "company" ? "Company-wide" : a.audience_department}</span>
            <span>{live ? `Published ${fmt("datetime", a.published_at)}` : a.status === "scheduled" ? `Scheduled for ${fmt("datetime", a.publish_at)}` : "Not published"} · {a.author_name}</span>
          </div>
          <p style={{ whiteSpace: "pre-wrap" }}>{a.body}</p>
          {live && a.requires_ack && (a.acked ? <span className="badge ok">You acknowledged this</span> : <ActionButton spec={{ label: "Acknowledge", variant: "primary", url: `/api/announcements/${a.id}/ack`, success: "Acknowledgment recorded." }} />)}
        </article>
        <div className="stack">
          {a.requires_ack && can(user, "announcements.edit") && <section className="card"><h3>Acknowledgments</h3><p><b>{a.ack_count}</b> recorded</p></section>}
          <section className="card"><h3>Attachments</h3>
            {docs.length === 0 ? <p className="muted">No attachments.</p> : <ul className="list">{docs.map((d) => <li key={d.id}><Link href={`/documents/${d.id}`}>{d.title}</Link></li>)}</ul>}
          </section>
        </div>
      </div>
    </>
  );
}
