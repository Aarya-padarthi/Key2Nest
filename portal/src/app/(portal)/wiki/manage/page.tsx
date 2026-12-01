import Link from "next/link";
import { pageCtx } from "@/lib/page";
import { can } from "@/lib/permissions";
import { listArticles, listFeedback } from "@/lib/services/wiki";
import { PageHead, Denied } from "@/components/page";
import { ActionButton, DataTable } from "@/components/ui";
import { fmt } from "@/lib/format";

export const metadata = { title: "Manage wiki" };

export default async function Manage() {
  const { user, run } = await pageCtx();
  if (!can(user, "wiki.edit") && !can(user, "wiki.approve")) return <Denied what="wiki management" />;
  const [articles, feedback] = await run(async (db) => [await listArticles(db, user, { manage: true }), await listFeedback(db)] as const);
  const open = feedback.filter((f) => f.status === "open");
  const today = new Date().toISOString().slice(0, 10);
  return (
    <>
      <PageHead title="Manage articles" crumbs={[{ label: "K2N Wiki", href: "/wiki" }]} description="All articles in every state, with review dates and open correction requests."
        actions={can(user, "wiki.create") && <Link className="btn primary" href="/wiki/new">New article</Link>} />
      <div className="stack">
        <DataTable rows={articles.map((a) => ({ ...a, review: a.next_review_on && a.next_review_on < today ? "review overdue" : "" }))}
          columns={[
            { key: "title", label: "Title", href: "/wiki/{slug}" }, { key: "category", label: "Category", hideSm: true }, { key: "status", label: "Status", type: "badge" },
            { key: "owner_name", label: "Owner", hideSm: true }, { key: "last_reviewed_on", label: "Last reviewed", type: "date", hideSm: true },
            { key: "next_review_on", label: "Next review", type: "date" }, { key: "review", label: "Flag", type: "badge" },
          ]}
          searchKeys={["title", "category", "owner_name"]} filters={[{ key: "status", label: "Statuses" }, { key: "category", label: "Categories" }]}
          actions={[
            ...(can(user, "wiki.edit") ? [{ label: "Submit", url: "/api/wiki/{id}/action", body: { action: "submit" }, withVersion: true, showIf: { key: "status", in: ["draft"] }, success: "Submitted for approval." }] : []),
            ...(can(user, "wiki.approve") ? [{ label: "Publish", variant: "primary", url: "/api/wiki/{id}/action", body: { action: "approve" }, withVersion: true, showIf: { key: "status", in: ["in_review"] }, success: "Article published." }] : []),
          ]} />
        <section className="card">
          <h2>Open correction requests</h2>
          {open.length === 0 ? <p className="muted">No open correction requests.</p> : (
            <ul className="list">{open.map((f) => (
              <li key={f.id}><span><Link href={`/wiki/${f.slug}`}>{f.title}</Link><br /><span className="small">{f.body}</span><br /><span className="small muted">{f.author} · {fmt("datetime", f.created_at)}</span></span>
                {can(user, "wiki.edit") && <span className="row"><ActionButton small spec={{ label: "Resolve", method: "PATCH", url: `/api/wiki/feedback/${f.id}`, body: { status: "resolved" }, success: "Marked resolved." }} /><ActionButton small spec={{ label: "Dismiss", method: "PATCH", url: `/api/wiki/feedback/${f.id}`, body: { status: "dismissed" }, success: "Dismissed." }} /></span>}</li>
            ))}</ul>
          )}
        </section>
      </div>
    </>
  );
}
