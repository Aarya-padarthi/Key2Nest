import Link from "next/link";
import { notFound } from "next/navigation";
import { pageCtx } from "@/lib/page";
import { can } from "@/lib/permissions";
import { AppError } from "@/lib/errors";
import { articleVersions, getArticle, listFeedback, relatedArticles } from "@/lib/services/wiki";
import { listDocuments } from "@/lib/services/documents";
import { renderMarkdown } from "@/lib/markdown";
import { PageHead, Denied } from "@/components/page";
import { ActionButton, Badge, FormButton } from "@/components/ui";
import { fmt } from "@/lib/format";

export const metadata = { title: "Wiki article" };

export default async function Article({ params }: { params: Promise<{ slug: string }> }) {
  const { user, run } = await pageCtx();
  if (!can(user, "wiki.view")) return <Denied what="the K2N Wiki" />;
  const { slug } = await params;
  const editor = can(user, "wiki.edit") || can(user, "wiki.approve");
  const data = await run(async (db) => {
    const a = await getArticle(db, slug);
    return {
      a, related: await relatedArticles(db, a),
      versions: editor ? await articleVersions(db, a.id) : [],
      feedback: await listFeedback(db, a.id),
      docs: can(user, "documents.view") ? await listDocuments(db, { entity: { type: "wiki_article", id: a.id } }) : [],
    };
  }).catch((e) => { if (e instanceof AppError && e.status === 404) notFound(); throw e; });
  const { a } = data;
  const act = (action: string) => ({ url: `/api/wiki/${a.id}/action`, body: { action, version: a.version } });
  return (
    <>
      <PageHead title={a.title} eyebrow={a.category} crumbs={[{ label: "Knowledge", href: "/knowledge" }, { label: "Articles", href: "/wiki" }]} description={a.summary ?? undefined}
        actions={<>
          {a.status !== "published" && <Badge value={a.status} />}
          {can(user, "wiki.edit") && a.status !== "archived" && <Link className="btn" href={`/wiki/${a.slug}/edit`}>Edit</Link>}
          {can(user, "wiki.edit") && a.status === "draft" && <ActionButton spec={{ label: "Submit for approval", variant: "primary", ...act("submit"), success: "Submitted for approval." }} />}
          {can(user, "wiki.approve") && a.status === "in_review" && <ActionButton spec={{ label: "Approve & publish", variant: "primary", ...act("approve"), success: "Article published." }} />}
          {can(user, "wiki.approve") && a.status === "in_review" && <ActionButton spec={{ label: "Return to draft", ...act("reject"), success: "Returned to draft." }} />}
          {can(user, "wiki.archive") && a.status !== "archived" && <ActionButton spec={{ label: "Archive", variant: "danger", ...act("archive"), confirm: "Archive this article? Readers will no longer see it. It can be restored later.", success: "Article archived." }} />}
          {can(user, "wiki.archive") && a.status === "archived" && <ActionButton spec={{ label: "Restore as draft", ...act("restore"), success: "Article restored as a draft." }} />}
        </>} />
      {a.status !== "published" && <div className="notice warn" style={{ marginBottom: 14 }}>This article is <b>{a.status.replace("_", " ")}</b> and is not visible to readers until it is approved and published.</div>}
      <div className="grid cols-main">
        <article className="card prose" dangerouslySetInnerHTML={{ __html: renderMarkdown(a.body) || '<p class="muted">This article has no content yet.</p>' }} />
        <div className="stack">
          <section className="card">
            <h3>About this article</h3>
            <dl className="dl">
              <dt>Owner</dt><dd>{a.owner_name ?? "—"}</dd>
              {editor && <><dt>Audience</dt><dd style={{ textTransform: "capitalize" }}>{a.audience}</dd></>}
              <dt>Published</dt><dd>{fmt("datetime", a.published_at)}</dd>
              <dt>Last reviewed</dt><dd>{fmt("date", a.last_reviewed_on)}</dd>
              <dt>Next review</dt><dd>{fmt("date", a.next_review_on)}</dd>
              <dt>Tags</dt><dd>{a.tags.length ? a.tags.map((t) => <Link key={t} className="badge" style={{ marginRight: 4 }} href={`/wiki?tag=${encodeURIComponent(t)}`}>{t}</Link>) : "—"}</dd>
            </dl>
          </section>
          {data.docs.length > 0 && <section className="card"><h3>Attachments</h3><ul className="list">{data.docs.map((d) => <li key={d.id}><Link href={`/documents/${d.id}`}>{d.title}</Link></li>)}</ul></section>}
          {data.related.length > 0 && <section className="card"><h3>Related articles</h3><ul className="list">{data.related.map((r) => <li key={r.slug}><Link href={`/wiki/${r.slug}`}>{r.title}</Link></li>)}</ul></section>}
          <section className="card">
            <h3>Feedback &amp; corrections</h3>
            <p className="small muted">Spotted something wrong or out of date? Tell the article owner.</p>
            <FormButton small label="Request a correction" spec={{ title: "Request a correction", url: `/api/wiki/${a.id}/feedback`, fields: [{ name: "body", label: "What should be corrected?", type: "textarea", required: true }], success: "Thank you — your correction request was sent to the wiki editors.", submitLabel: "Send" }} />
            {data.feedback.length > 0 && <ul className="list" style={{ marginTop: 8 }}>{data.feedback.map((f) => (
              <li key={f.id}><span className="small">{f.body}<br /><span className="muted">{f.author} · {fmt("date", new Date(f.created_at).toISOString())}</span></span>
                <span className="row"><Badge value={f.status} />{can(user, "wiki.edit") && f.status === "open" && <ActionButton small spec={{ label: "Resolve", method: "PATCH", url: `/api/wiki/feedback/${f.id}`, body: { status: "resolved" }, success: "Marked resolved." }} />}</span></li>
            ))}</ul>}
          </section>
          {editor && data.versions.length > 0 && (
            <section className="card"><h3>Version history</h3>
              <ul className="list">{data.versions.map((v) => <li key={v.version_no}><span className="small">v{v.version_no} · {v.status.replace("_", " ")}{v.note ? ` — ${v.note}` : ""}</span><span className="small muted nowrap">{v.editor ?? "—"} · {fmt("datetime", v.edited_at)}</span></li>)}</ul>
            </section>
          )}
        </div>
      </div>
    </>
  );
}
