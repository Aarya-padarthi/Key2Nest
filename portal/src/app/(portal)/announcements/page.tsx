import Link from "next/link";
import { pageCtx } from "@/lib/page";
import { can } from "@/lib/permissions";
import { feed } from "@/lib/services/announcements";
import { PageHead, Denied } from "@/components/page";
import { KnowledgeTabs } from "@/components/areas";
import { ActionButton } from "@/components/ui";
import { fmt } from "@/lib/format";

export const metadata = { title: "Announcements" };

export default async function Announcements() {
  const { user, run } = await pageCtx();
  if (!can(user, "announcements.view")) return <Denied what="announcements" />;
  const items = await run((db) => feed(db, 100));
  return (
    <>
      <PageHead title="Announcements" crumbs={[{ label: "Knowledge", href: "/knowledge" }]} description="Published company updates."
        actions={(can(user, "announcements.create") || can(user, "announcements.approve")) && <Link className="btn primary" href="/announcements/manage">Manage announcements</Link>} />
      <KnowledgeTabs user={user} current="announcements" />
      {items.length === 0 ? <div className="card empty"><b>No announcements yet</b>Published announcements for the company or your department appear here.</div> : (
        <div className="stack">
          {items.map((a) => (
            <article key={a.id} className="card" style={a.is_important ? { borderLeft: "3px solid #b3372f" } : undefined}>
              <div className="row small muted">
                {a.is_important && <span className="badge err">Important</span>}
                <span className="badge">{a.audience === "company" ? "Company-wide" : a.audience_department}</span>
                <span>{fmt("datetime", a.published_at)} · {a.author_name}</span>
              </div>
              <h2 style={{ margin: "8px 0" }}><Link href={`/announcements/${a.id}`}>{a.title}</Link></h2>
              <p style={{ whiteSpace: "pre-wrap" }}>{a.body.length > 420 ? a.body.slice(0, 420) + "…" : a.body}</p>
              {a.requires_ack && (a.acked ? <span className="badge ok">You acknowledged this</span> : <ActionButton small spec={{ label: "Acknowledge", variant: "primary", url: `/api/announcements/${a.id}/ack`, success: "Acknowledgment recorded." }} />)}
            </article>
          ))}
        </div>
      )}
    </>
  );
}
