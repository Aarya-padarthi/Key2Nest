import Link from "next/link";
import { pageCtx, first, type Search } from "@/lib/page";
import { can } from "@/lib/permissions";
import { listArticles } from "@/lib/services/wiki";
import { setting } from "@/lib/services/settings";
import { PageHead, Denied } from "@/components/page";
import { KnowledgeTabs } from "@/components/areas";
import { fmt } from "@/lib/format";

export const metadata = { title: "K2N Wiki" };

export default async function Wiki({ searchParams }: { searchParams: Search }) {
  const { user, run } = await pageCtx();
  if (!can(user, "wiki.view")) return <Denied what="the K2N Wiki" />;
  const sp = await searchParams;
  const term = (first(sp.q) ?? "").trim().toLowerCase();
  const cat = first(sp.category) ?? "";
  const tag = first(sp.tag) ?? "";
  const [articles, categories] = await run(async (db) => [await listArticles(db, user), await setting<string[]>(db, "wiki.categories", [])] as const);
  const shown = articles.filter((a) => (!cat || a.category === cat) && (!tag || a.tags.includes(tag)) &&
    (!term || [a.title, a.summary ?? "", a.body, a.tags.join(" ")].some((s) => s.toLowerCase().includes(term))));
  const counts = Object.fromEntries(categories.map((c) => [c, articles.filter((a) => a.category === c).length]));
  return (
    <>
      <PageHead title="Articles & policies" crumbs={[{ label: "Knowledge", href: "/knowledge" }]} description="Approved company information, policies, SOPs, FAQs and training material."
        actions={<>
          {(can(user, "wiki.edit") || can(user, "wiki.approve")) && <Link className="btn" href="/wiki/manage">Manage articles</Link>}
          {can(user, "wiki.create") && <Link className="btn primary" href="/wiki/new">New article</Link>}
        </>} />
      <KnowledgeTabs user={user} current="articles" />
      <div className="grid" style={{ gridTemplateColumns: "minmax(0, 250px) minmax(0, 1fr)", alignItems: "start" }} id="wiki-grid">
        <aside className="card" aria-label="Categories">
          <h3 style={{ marginBottom: 8 }}>Categories</h3>
          <ul className="tree">
            <li><Link href="/wiki" aria-current={!cat ? "true" : undefined}>All articles <span className="muted">{articles.length}</span></Link></li>
            {categories.map((c) => <li key={c}><Link href={`/wiki?category=${encodeURIComponent(c)}`} aria-current={cat === c ? "true" : undefined}>{c} <span className="muted">{counts[c]}</span></Link></li>)}
          </ul>
        </aside>
        <div className="stack">
          <form className="row" role="search" action="/wiki">
            {cat && <input type="hidden" name="category" value={cat} />}
            <input type="search" name="q" defaultValue={first(sp.q) ?? ""} placeholder="Search the wiki…" aria-label="Search the wiki" style={{ maxWidth: 420 }} />
            <button className="btn" type="submit">Search</button>
            {(term || cat || tag) && <Link href="/wiki" className="small">Clear filters</Link>}
          </form>
          {tag && <div className="small muted">Tag: <span className="badge gold">{tag}</span></div>}
          {shown.length === 0 ? (
            <div className="card empty"><b>{articles.length ? "No matching articles" : "No published articles yet"}</b>{articles.length ? "Try a different search or category." : "Articles appear here once they are approved and published."}</div>
          ) : shown.map((a) => (
            <article key={a.id} className="card">
              <div className="eyebrow">{a.category}</div>
              <h2 style={{ margin: "4px 0 6px" }}><Link href={`/wiki/${a.slug}`}>{a.title}</Link></h2>
              {a.summary && <p>{a.summary}</p>}
              <div className="row small muted">
                <span>Owner: {a.owner_name ?? "—"}</span><span>· Last reviewed {fmt("date", a.last_reviewed_on)}</span>
                {a.tags.map((t) => <Link key={t} className="badge" href={`/wiki?tag=${encodeURIComponent(t)}`}>{t}</Link>)}
              </div>
            </article>
          ))}
        </div>
      </div>
      <style>{`@media (max-width: 860px) { #wiki-grid { grid-template-columns: 1fr !important; } }`}</style>
    </>
  );
}
