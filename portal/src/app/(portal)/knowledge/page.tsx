import Link from "next/link";
import { pageCtx, first, type Search } from "@/lib/page";
import { can } from "@/lib/permissions";
import { q } from "@/lib/db";
import { fmt } from "@/lib/format";
import { listArticles } from "@/lib/services/wiki";
import { feed } from "@/lib/services/announcements";
import { listDocuments, listFolders } from "@/lib/services/documents";
import { search } from "@/lib/services/search";
import { setting } from "@/lib/services/settings";
import { PageHead, Denied } from "@/components/page";
import { KnowledgeTabs } from "@/components/areas";

export const metadata = { title: "Knowledge" };

/** One hub for company knowledge: articles and policies, documents, lender resources, templates, training and announcements. */
export default async function Knowledge({ searchParams }: { searchParams: Search }) {
  const { user, run } = await pageCtx();
  const wiki = can(user, "wiki.view"), docs = can(user, "documents.view"), ann = can(user, "announcements.view");
  if (!wiki && !docs && !ann) return <Denied what="the knowledge hub" />;
  const term = (first((await searchParams).q) ?? "").trim();
  const d = await run(async (db) => ({
    hits: term ? (await search(db, user, term)).filter((h) => ["Wiki", "Document", "Announcement"].includes(h.type)) : [],
    articles: wiki ? await listArticles(db, user) : [],
    categories: wiki ? await setting<string[]>(db, "wiki.categories", []) : [],
    news: ann ? await feed(db, 3) : [],
    folders: docs ? (await listFolders(db)).filter((f) => !f.parent_id || !f.path.includes("/")) : [],
    recentDocs: docs ? (await listDocuments(db)).sort((a, b) => String(b.uploaded_at).localeCompare(String(a.uploaded_at))).slice(0, 5) : [],
    pending: can(user, "wiki.approve") || can(user, "announcements.approve") || can(user, "documents.archive")
      ? (await q<{ n: number }>(db, `select ((select count(*) from wiki_articles where status = 'in_review') + (select count(*) from announcements where status = 'in_review') + (select count(*) from archive_requests where status = 'pending'))::int as n`))[0]?.n ?? 0 : 0,
  }));
  // Readers see the topics that have content; editors see every topic so they can fill the gaps.
  const counts = d.categories.map((c) => ({ c, n: d.articles.filter((a) => a.category === c).length })).filter((x) => x.n > 0 || can(user, "wiki.edit"));
  const recent = [...d.articles].sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at))).slice(0, 5);
  return (
    <>
      <PageHead title="Knowledge" description="Company information, policies, procedures, documents, lender resources, templates, training material and announcements." />
      <KnowledgeTabs user={user} current="overview" />
      <div className="stack" style={{ gap: 22 }}>
        <form className="search search-lg" role="search" action="/knowledge">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true"><path d="M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14Zm5-2 5 5" /></svg>
          <input type="search" name="q" defaultValue={term} placeholder="Search articles, policies, documents and announcements…" aria-label="Search knowledge" />
        </form>
        {d.pending > 0 && <div className="notice info"><Link href="/approvals">{d.pending} item{d.pending === 1 ? "" : "s"} waiting for approval</Link></div>}

        {term ? (
          <section className="card" aria-label="Search results">
            <div className="spread"><h2>Results for “{term}”</h2><Link href="/knowledge" className="small">Clear</Link></div>
            {d.hits.length === 0 ? <p className="muted">Nothing you have access to matches this search.</p> : (
              <ul className="list">{d.hits.map((h, i) => <li key={i}><span><span className="badge" style={{ marginRight: 8 }}>{h.type === "Wiki" ? "Article" : h.type}</span><Link href={h.href}>{h.title}</Link></span><span className="small muted">{h.detail}</span></li>)}</ul>
            )}
          </section>
        ) : (
          <>
            {wiki && (
              <section aria-labelledby="k-browse">
                <h2 id="k-browse" className="section-title">Browse by topic</h2>
                <div className="topics">
                  {counts.map(({ c, n }) => <Link key={c} href={`/wiki?category=${encodeURIComponent(c)}`} className="topic"><span>{c}</span><span className="muted small">{n}</span></Link>)}
                </div>
              </section>
            )}
            <div className="grid cols-2">
              {wiki && (
                <section className="card"><div className="spread"><h2>Recently updated</h2><Link href="/wiki" className="small">All articles</Link></div>
                  {recent.length === 0 ? <p className="muted">No published articles yet.</p> : <ul className="list">{recent.map((a) => <li key={a.id}><Link href={`/wiki/${a.slug}`}>{a.title}</Link><span className="small muted">{a.category}</span></li>)}</ul>}
                </section>
              )}
              {ann && (
                <section className="card"><div className="spread"><h2>Announcements</h2><Link href="/announcements" className="small">All announcements</Link></div>
                  {d.news.length === 0 ? <p className="muted">No announcements yet.</p> : <ul className="list">{d.news.map((a) => <li key={a.id}><Link href={`/announcements/${a.id}`}>{a.title}</Link><span className="small muted nowrap">{fmt("date", a.published_at)}</span></li>)}</ul>}
                </section>
              )}
              {docs && (
                <section className="card"><div className="spread"><h2>Document library</h2><Link href="/documents" className="small">All documents</Link></div>
                  {d.folders.length === 0 ? <p className="muted">No document folders are available to you.</p> : <ul className="list">{d.folders.map((f) => <li key={f.id}><Link href={`/documents?folder=${f.id}`}>{f.name.replace(/^\d+_/, "").replace(/_/g, " ")}</Link></li>)}</ul>}
                </section>
              )}
              {docs && d.recentDocs.length > 0 && (
                <section className="card"><h2>Recently added documents</h2>
                  <ul className="list">{d.recentDocs.map((x) => <li key={x.id}><Link href={`/documents/${x.id}`}>{x.title}</Link><span className="small muted">{x.is_link ? "Drive link" : x.category ?? ""}</span></li>)}</ul>
                </section>
              )}
            </div>
          </>
        )}
      </div>
    </>
  );
}
