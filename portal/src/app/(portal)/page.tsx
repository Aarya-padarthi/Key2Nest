import Link from "next/link";
import { pageCtx } from "@/lib/page";
import { can } from "@/lib/permissions";
import { hasAdminArea, seesPeople } from "@/lib/nav";
import { feed } from "@/lib/services/announcements";
import { fmt } from "@/lib/format";
import { Icon, SearchBox } from "@/components/shell";

export const metadata = { title: "Home" };

/** Landing page: a welcome, search, the areas this person can use, and recent company announcements. Nothing operational. */
export default async function Home() {
  const { user, run } = await pageCtx();
  const news = can(user, "announcements.view") ? await run((db) => feed(db, 4)) : [];
  const people = seesPeople(user) && can(user, "employees.view");
  const shortcuts = [
    people ? { href: "/employees", icon: "people", title: "People", text: "Employee profiles, MLO onboarding, licensing and training." }
      : { href: "/profile", icon: "people", title: "My Profile", text: "Your profile, onboarding, licences and training." },
    { href: "/knowledge", icon: "book", title: "Knowledge", text: "Policies, procedures, documents, lender resources and announcements." },
    ...(hasAdminArea(user) ? [{ href: "/admin", icon: "lock", title: "Admin", text: "Employees, access, knowledge and workflow administration." }] : []),
  ];
  return (
    <div className="home">
      <section className="hero" aria-labelledby="welcome">
        <div className="eyebrow">Key2Nest Home Loans</div>
        <h1 id="welcome">Welcome to Key2Nest</h1>
        <p>Your internal home for company knowledge, people and day-to-day administration — one sign-in, one place to look.</p>
        <SearchBox large />
      </section>

      <nav className="areas" aria-label="Portal areas">
        {shortcuts.map((a) => (
          <Link key={a.href} href={a.href} className="area">
            <span className="area-icon"><Icon name={a.icon} /></span>
            <span><b>{a.title}</b><span>{a.text}</span></span>
          </Link>
        ))}
      </nav>

      <section aria-labelledby="h-news" className="news">
        <div className="spread"><h2 id="h-news">Company announcements</h2><Link href="/announcements" className="small">View all</Link></div>
        {news.length === 0 ? <p className="muted">No announcements have been published yet.</p> : (
          <ul className="list">
            {news.map((a) => (
              <li key={a.id}>
                <span><Link href={`/announcements/${a.id}`}>{a.title}</Link>{a.is_important && <> <span className="badge err">Important</span></>}</span>
                <span className="small muted nowrap">{fmt("date", a.published_at)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
