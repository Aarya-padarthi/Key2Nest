import Link from "next/link";
import { pageCtx } from "@/lib/page";
import { can } from "@/lib/permissions";
import { q } from "@/lib/db";
import { listArchiveRequests } from "@/lib/services/documents";
import { PageHead, Denied } from "@/components/page";
import { ActionButton } from "@/components/ui";
import { fmt } from "@/lib/format";

export const metadata = { title: "Approvals" };

export default async function Approvals() {
  const { user, run } = await pageCtx();
  const wiki = can(user, "wiki.approve"), ann = can(user, "announcements.approve"), docs = can(user, "documents.archive");
  if (!wiki && !ann && !docs) return <Denied what="approvals" />;
  const data = await run(async (db) => ({
    articles: wiki ? await q<{ id: string; slug: string; title: string; category: string; version: number; submitted_by: string | null; submitter: string | null; updated_at: string }>(db,
      "select a.id, a.slug, a.title, a.category, a.version, a.submitted_by, a.updated_at, (select display_name from user_directory u where u.id = a.submitted_by) as submitter from wiki_articles a where a.status = 'in_review' order by a.updated_at") : [],
    announcements: ann ? await q<{ id: string; title: string; version: number; submitted_by: string | null; submitter: string | null; publish_at: string | null; updated_at: string }>(db,
      "select a.id, a.title, a.version, a.submitted_by, a.publish_at, a.updated_at, (select display_name from user_directory u where u.id = a.submitted_by) as submitter from announcements a where a.status = 'in_review' order by a.updated_at") : [],
    archives: docs ? await listArchiveRequests(db) : [],
  }));
  const none = !data.articles.length && !data.announcements.length && !data.archives.length;
  return (
    <>
      <PageHead title="Pending approvals" description="Items waiting for a decision. Content you submitted yourself must be approved by someone else." />
      {none && <div className="card empty"><b>Nothing is waiting for approval</b>Submitted wiki articles, announcements and document archive requests appear here.</div>}
      <div className="stack">
        {data.articles.length > 0 && (
          <section className="card"><h2>Wiki articles</h2>
            <ul className="list">{data.articles.map((a) => (
              <li key={a.id}><span><Link href={`/wiki/${a.slug}`}>{a.title}</Link> <span className="small muted">· {a.category} · submitted by {a.submitter ?? "—"} · {fmt("datetime", a.updated_at)}</span></span>
                <span className="row"><ActionButton small spec={{ label: "Approve & publish", variant: "primary", url: `/api/wiki/${a.id}/action`, body: { action: "approve", version: a.version }, success: "Article published." }} />
                  <ActionButton small spec={{ label: "Return to draft", url: `/api/wiki/${a.id}/action`, body: { action: "reject", version: a.version }, success: "Article returned to draft." }} /></span></li>
            ))}</ul></section>
        )}
        {data.announcements.length > 0 && (
          <section className="card"><h2>Announcements</h2>
            <ul className="list">{data.announcements.map((a) => (
              <li key={a.id}><span><Link href={`/announcements/${a.id}`}>{a.title}</Link> <span className="small muted">· submitted by {a.submitter ?? "—"}{a.publish_at ? ` · scheduled for ${fmt("datetime", a.publish_at)}` : ""}</span></span>
                <span className="row"><ActionButton small spec={{ label: a.publish_at && new Date(a.publish_at) > new Date() ? "Approve & schedule" : "Approve & publish", variant: "primary", url: `/api/announcements/${a.id}/action`, body: { action: "approve", version: a.version }, success: "Announcement approved." }} />
                  <ActionButton small spec={{ label: "Return to draft", url: `/api/announcements/${a.id}/action`, body: { action: "reject", version: a.version }, success: "Announcement returned to draft." }} /></span></li>
            ))}</ul></section>
        )}
        {data.archives.length > 0 && (
          <section className="card"><h2>Document archive requests</h2>
            <ul className="list">{data.archives.map((r) => (
              <li key={r.id}><span><Link href={`/documents/${r.document_id}`}>{r.title}</Link> <span className="small muted">· {r.folder_path} · requested by {r.requested_by_name ?? "—"} — “{r.reason}”</span></span>
                <span className="row"><ActionButton small spec={{ label: "Approve archive", variant: "danger", url: `/api/archive-requests/${r.id}`, body: { approve: true }, confirm: "Archive this document? It is hidden from lists but retained.", success: "Document archived." }} />
                  <ActionButton small spec={{ label: "Reject", url: `/api/archive-requests/${r.id}`, body: { approve: false }, success: "Archive request rejected." }} /></span></li>
            ))}</ul></section>
        )}
      </div>
    </>
  );
}
