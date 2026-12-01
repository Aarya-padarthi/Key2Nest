import Link from "next/link";
import { pageCtx } from "@/lib/page";
import { can } from "@/lib/permissions";
import { dashboard } from "@/lib/services/dashboard";
import { feed } from "@/lib/services/announcements";
import { PageHead, Synthetic } from "@/components/page";
import { Badge } from "@/components/ui";
import { fmt } from "@/lib/format";

export const metadata = { title: "Home" };

export default async function Home() {
  const { user, run } = await pageCtx();
  const [d, news] = await run(async (db) => [await dashboard(db, user), can(user, "announcements.view") ? await feed(db, 5) : []] as const);
  const title = { management: "Company overview", admin: "Administration dashboard", employee: "My workspace" }[d.kind];
  return (
    <>
      <PageHead title={`Welcome, ${user.name.split(" ")[0]}`} eyebrow={title}
        description={d.me ? `${d.me.designation} · ${d.me.department} · ${d.me.employee_code}${d.me.manager_name ? ` · Reports to ${d.me.manager_name}` : ""}` : undefined} />
      <div className="stack">
        <Synthetic />
        <div className="metrics">
          <Link className={`metric warn ${d.taskCounts?.open ? "" : ""}`} href="/tasks"><b>{d.taskCounts?.open ?? 0}</b><span>{d.kind === "employee" ? "My open tasks" : "Open tasks"}</span></Link>
          <Link className={`metric warn ${d.taskCounts?.overdue ? "nonzero" : ""}`} href="/tasks"><b>{d.taskCounts?.overdue ?? 0}</b><span>Overdue tasks</span></Link>
          {d.kind !== "employee" && <Link className={`metric warn ${d.taskCounts?.escalated ? "nonzero" : ""}`} href="/tasks"><b>{d.taskCounts?.escalated ?? 0}</b><span>Escalated tasks</span></Link>}
          {(can(user, "wiki.approve") || can(user, "announcements.approve") || can(user, "documents.archive")) && (
            <Link className={`metric warn ${d.approvals ? "nonzero" : ""}`} href="/approvals"><b>{d.approvals}</b><span>Pending approvals</span></Link>
          )}
        </div>
        {d.sections.map((s) => (
          <section key={s.title} aria-label={s.title}>
            <h2 style={{ marginBottom: 10 }}>{s.title}</h2>
            <div className="metrics">
              {s.metrics.map((m) => (
                <Link key={m.label} href={m.href ?? "/"} className={`metric ${m.tone ?? ""} ${m.value ? "nonzero" : ""}`}><b>{m.value}</b><span>{m.label}</span></Link>
              ))}
            </div>
          </section>
        ))}
        <div className="grid cols-2">
          <section className="card">
            <div className="spread"><h2>My tasks</h2><Link href="/tasks" className="small">All tasks</Link></div>
            {d.myTasks.length === 0 ? <div className="empty"><b>No open tasks</b>Tasks assigned to you or your team appear here.</div> : (
              <ul className="list">
                {d.myTasks.map((t) => (
                  <li key={t.id}>
                    <Link href={`/tasks/${t.id}`}>{t.title}</Link>
                    <span className="row nowrap" style={{ flexWrap: "nowrap" }}>
                      {t.due_date && <span className={`small ${t.is_overdue ? "" : "muted"}`} style={t.is_overdue ? { color: "var(--err)", fontWeight: 600 } : undefined}>{fmt("date", t.due_date)}</span>}
                      <Badge value={t.priority} />
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className="card">
            <div className="spread"><h2>Announcements</h2><Link href="/announcements" className="small">All announcements</Link></div>
            {news.length === 0 ? <div className="empty"><b>No announcements</b>Published company updates appear here.</div> : (
              <ul className="list">
                {news.map((a) => (
                  <li key={a.id}>
                    <span><Link href={`/announcements/${a.id}`}>{a.title}</Link>{a.is_important && <> <span className="badge err">Important</span></>}
                      {a.requires_ack && !a.acked && <> <span className="badge warn">Acknowledgment required</span></>}</span>
                    <span className="small muted nowrap">{fmt("date", a.published_at ? new Date(a.published_at).toISOString() : null)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          {d.training.length > 0 && (
            <section className="card">
              <div className="spread"><h2>My training requirements</h2><Link href="/compliance" className="small">Details</Link></div>
              <ul className="list">{d.training.map((t) => <li key={t.id}><span>{t.name}</span><span className="row"><span className="small muted">{t.due_on ? `Due ${fmt("date", t.due_on)}` : "No due date set"}</span><Badge value={t.status} /></span></li>)}</ul>
            </section>
          )}
          {d.missing.length > 0 && (
            <section className="card">
              <h2>Missing employee information</h2>
              <ul className="list">{d.missing.map((m) => <li key={m.id}><Link href={`/employees/${m.id}`}>{m.name} <span className="muted small">{m.employee_code}</span></Link><span className="small muted">{m.gaps.join(", ")}</span></li>)}</ul>
            </section>
          )}
          <section className="card">
            <h2>Company resources</h2>
            <ul className="list">
              <li><Link href="/wiki">K2N Wiki &amp; knowledge hub</Link><span className="small muted">Policies, procedures, FAQs</span></li>
              <li><Link href="/documents">Document centre</Link><span className="small muted">Shared Drive structure</span></li>
              <li><Link href="/employees">Employee directory</Link><span className="small muted">Find a colleague</span></li>
              <li><Link href="/profile">My profile</Link><span className="small muted">My record, licences and training</span></li>
            </ul>
          </section>
        </div>
      </div>
    </>
  );
}
