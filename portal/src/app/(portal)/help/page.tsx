import Link from "next/link";
import { pageCtx } from "@/lib/page";
import { can } from "@/lib/permissions";
import { listArticles } from "@/lib/services/wiki";
import { PageHead } from "@/components/page";

export const metadata = { title: "Help & Support" };

/** Common help entry point for every profile: general FAQs and training resources from the wiki. */
export default async function Help() {
  const { user, run } = await pageCtx();
  const articles = can(user, "wiki.view") ? await run((db) => listArticles(db, user)) : [];
  const pick = (c: string) => articles.filter((a) => a.category === c);
  const sections = [["Frequently asked questions", pick("Frequently asked questions")], ["Training and educational resources", pick("Training and educational resources")], ["Templates and forms", pick("Templates and forms")]] as const;
  return (
    <>
      <PageHead title="Help & Support" description="Where to find answers and who to ask." />
      <div className="grid cols-2">
        <section className="card">
          <h2>Getting help</h2>
          <ul className="list">
            <li><span>Something on a wiki page is wrong or out of date</span><span className="small muted">Open the article and use “Request a correction”.</span></li>
            <li><span>You need access you don’t have</span><span className="small muted">Ask a portal administrator; access is granted per person.</span></li>
            <li><span>Your own record is incorrect</span><span className="small muted">Contact the Admin team. <Link href="/profile">View my profile</Link></span></li>
          </ul>
          <p className="small muted" style={{ marginTop: 10 }}>Support contact details are pending configuration.</p>
        </section>
        {sections.map(([title, list]) => (
          <section className="card" key={title}>
            <h2>{title}</h2>
            {list.length === 0 ? <p className="muted">No published articles in this category yet.</p> : <ul className="list">{list.map((a) => <li key={a.id}><Link href={`/wiki/${a.slug}`}>{a.title}</Link></li>)}</ul>}
          </section>
        ))}
      </div>
    </>
  );
}
