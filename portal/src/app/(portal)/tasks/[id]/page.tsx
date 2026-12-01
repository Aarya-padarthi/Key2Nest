import Link from "next/link";
import { notFound } from "next/navigation";
import { pageCtx, lookups, opts } from "@/lib/page";
import { can } from "@/lib/permissions";
import { AppError } from "@/lib/errors";
import { getTask, listTasks } from "@/lib/services/tasks";
import { PageHead, Denied } from "@/components/page";
import { ActionButton, Badge, FormButton } from "@/components/ui";
import { fmt } from "@/lib/format";

export const metadata = { title: "Task" };

export default async function TaskPage({ params }: { params: Promise<{ id: string }> }) {
  const { user, run } = await pageCtx();
  if (!can(user, "tasks.view")) return <Denied what="tasks" />;
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const data = await run(async (db) => ({ ...(await getTask(db, id)), l: await lookups(db), others: await listTasks(db, user, can(user, "tasks.view_all") ? "all" : "mine") }))
    .catch((e) => { if (e instanceof AppError && e.status === 404) notFound(); throw e; });
  const { task: t, comments, dependencies, history, l } = data;
  const editable = can(user, "tasks.edit") && !["done", "cancelled"].includes(t.status);
  const workflow = t.source_type === "onboarding_stage";
  const url = `/api/tasks/${t.id}`;
  return (
    <>
      <PageHead title={t.title} crumbs={[{ label: "Tasks", href: "/tasks" }]}
        actions={<>
          {editable && !workflow && t.status === "open" && <ActionButton spec={{ label: "Start", url, method: "PATCH", body: { version: t.version, status: "in_progress" }, success: "Task started." }} />}
          {editable && <ActionButton spec={{ label: "Mark complete", variant: "primary", url, method: "PATCH", body: { version: t.version, status: "done" }, prompt: { name: "completion_evidence", label: "Completion evidence / note (optional)" }, success: workflow ? "Task completed and the workflow stage was updated." : "Task completed." }} />}
          {can(user, "tasks.edit") && !workflow && ["done", "cancelled"].includes(t.status) && <ActionButton spec={{ label: "Reopen", url, method: "PATCH", body: { version: t.version, status: "open" }, success: "Task reopened." }} />}
          {editable && !workflow && (
            <FormButton label="Edit" spec={{ title: "Edit task", url, method: "PATCH", extra: { version: t.version }, success: "Task updated.",
              fields: [
                { name: "title", label: "Title", required: true, wide: true }, { name: "description", label: "Description", type: "textarea" },
                ...(can(user, "tasks.view_all") ? [{ name: "assignee_user_id", label: "Assign to person", type: "select" as const, options: l.users }, { name: "assignee_role", label: "…or team", type: "select" as const, options: l.roles }] : []),
                { name: "priority", label: "Priority", type: "select", options: opts(["low", "normal", "high", "urgent"]), required: true },
                { name: "status", label: "Status", type: "select", options: opts(["open", "in_progress", "blocked", "cancelled"]), required: true },
                { name: "due_date", label: "Due date", type: "date" },
                { name: "depends_on", label: "Depends on", type: "multi", options: data.others.filter((o) => o.id !== t.id && !["done", "cancelled"].includes(o.status)).slice(0, 40).map((o) => ({ value: o.id, label: o.title })) },
              ] }} initial={{ ...t, depends_on: dependencies.map((d) => d.id) }} />
          )}
        </>} />
      <div className="grid cols-main">
        <div className="stack">
          <section className="card">
            <div className="row" style={{ marginBottom: 10 }}><Badge value={t.status} /><Badge value={t.priority} />{t.is_escalated ? <span className="badge err">Escalated</span> : t.is_overdue ? <span className="badge err">Overdue</span> : null}{workflow && <span className="badge gold">Workflow task</span>}</div>
            <p style={{ whiteSpace: "pre-wrap" }}>{t.description ?? <span className="muted">No description.</span>}</p>
            {workflow && t.related_employee_id && <p><Link href={`/onboarding/${t.related_employee_id}`}>Open the onboarding workflow</Link> — completing this task completes its stage.</p>}
            {t.completion_evidence && <div className="notice ok">Completion evidence: {t.completion_evidence}</div>}
          </section>
          <section className="card">
            <h2>Comments</h2>
            {comments.length === 0 ? <p className="muted">No comments yet.</p> : <ul className="list">{comments.map((c) => <li key={c.id}><span style={{ whiteSpace: "pre-wrap" }}>{c.body}</span><span className="small muted nowrap">{c.author_name} · {fmt("datetime", c.created_at)}</span></li>)}</ul>}
            <div style={{ marginTop: 10 }}><FormButton small label="Add comment" spec={{ title: "Add comment", url: `/api/tasks/${t.id}/comments`, fields: [{ name: "body", label: "Comment", type: "textarea", required: true }], success: "Comment added.", submitLabel: "Post comment" }} /></div>
          </section>
        </div>
        <div className="stack">
          <section className="card">
            <h2>Details</h2>
            <dl className="dl">
              <dt>Assigned to</dt><dd>{t.assignee_name ?? "—"}</dd>
              <dt>Due</dt><dd>{fmt("date", t.due_date)}</dd>
              <dt>Related employee</dt><dd>{t.related_employee_id ? <Link href={`/employees/${t.related_employee_id}`}>{t.employee_name}</Link> : "—"}</dd>
              <dt>Module</dt><dd style={{ textTransform: "capitalize" }}>{t.module ?? "—"}</dd>
              <dt>Created</dt><dd>{fmt("datetime", t.created_at)}</dd>
              <dt>Completed</dt><dd>{fmt("datetime", t.completed_at)}</dd>
            </dl>
          </section>
          <section className="card">
            <h2>Dependencies</h2>
            {dependencies.length === 0 ? <p className="muted">None.</p> : <ul className="list">{dependencies.map((d) => <li key={d.id}><Link href={`/tasks/${d.id}`}>{d.title}</Link><Badge value={d.status} /></li>)}</ul>}
          </section>
          <section className="card">
            <h2>History</h2>
            {history.length === 0 ? <p className="muted">No recorded changes.</p> : <ul className="list">{history.map((h, i) => <li key={i}><span className="small">{h.summary}</span><span className="small muted nowrap">{h.actor_label} · {fmt("datetime", h.at)}</span></li>)}</ul>}
          </section>
        </div>
      </div>
    </>
  );
}
