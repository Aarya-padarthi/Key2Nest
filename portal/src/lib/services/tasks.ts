import "server-only";
import { z } from "zod";
import { q, one, type Db } from "../db";
import { audit, diff } from "../audit";
import { conflict, forbidden, invalid, notFound, stale } from "../errors";
import { can, type SessionUser } from "../permissions";
import { zDate, zOptId, zOptText, zText } from "../http";
import { stageAction } from "./workflows";

export const taskInput = z.object({
  title: zText(200),
  description: zOptText(4000),
  assignee_user_id: zOptId,
  assignee_role: z.union([z.string().trim().max(40), z.null()]).optional().transform((v) => v || null),
  module: zOptText(40),
  related_employee_id: zOptId,
  priority: z.enum(["low", "normal", "high", "urgent"]).default("normal"),
  due_date: zDate,
  depends_on: z.array(z.uuid()).max(20).optional(),
});

export type TaskRow = {
  id: string; title: string; description: string | null; assignee_user_id: string | null; assignee_role: string | null;
  assignee_name: string | null; module: string | null; source_type: string | null; source_id: string | null;
  related_employee_id: string | null; employee_name: string | null; priority: string; due_date: string | null; status: string;
  completion_evidence: string | null; completed_at: string | null; created_by: string | null; version: number;
  created_at: string; is_escalated: boolean; is_overdue: boolean; blocked_by: number;
};

const SELECT = `select t.id, t.title, t.description, t.assignee_user_id, t.assignee_role, t.module, t.source_type, t.source_id,
  t.related_employee_id, t.priority, t.due_date::text, t.status, t.completion_evidence, t.completed_at, t.created_by, t.version, t.created_at,
  coalesce((select display_name from user_directory u where u.id = t.assignee_user_id), (select name from roles r where r.key = t.assignee_role) || ' (team)') as assignee_name,
  (select e.first_name || ' ' || e.last_name from employees e where e.id = t.related_employee_id) as employee_name,
  (t.status not in ('done','cancelled') and t.due_date < current_date) as is_overdue,
  (t.status not in ('done','cancelled') and t.due_date + (select (value #>> '{}')::int from settings where key = 'tasks.escalation_days') < current_date) as is_escalated,
  (select count(*)::int from task_dependencies d join tasks p on p.id = d.depends_on_task_id where d.task_id = t.id and p.status not in ('done','cancelled')) as blocked_by
  from tasks t where t.archived_at is null`;

export async function listTasks(db: Db, user: SessionUser, scope: "mine" | "all") {
  const mine = scope === "mine" ? "and (t.assignee_user_id = $1 or t.assignee_role = $2)" : "";
  return q<TaskRow>(db, `${SELECT} ${mine} order by (t.status in ('done','cancelled')), t.due_date nulls last, t.created_at desc limit 500`, scope === "mine" ? [user.id, user.role] : []);
}

export async function getTask(db: Db, id: string) {
  const task = await one<TaskRow>(db, `${SELECT} and t.id = $1`, [id]);
  if (!task) throw notFound("Task");
  const comments = await q<{ id: string; body: string; created_at: string; author_name: string }>(
    db, "select c.id, c.body, c.created_at, (select display_name from user_directory u where u.id = c.author_id) as author_name from task_comments c where c.task_id = $1 order by c.created_at", [id]);
  const dependencies = await q<{ id: string; title: string; status: string }>(
    db, "select p.id, p.title, p.status from task_dependencies d join tasks p on p.id = d.depends_on_task_id where d.task_id = $1", [id]);
  const history = await q<{ at: string; actor_label: string | null; summary: string }>(
    db, "select at, actor_label, summary from task_history($1)", [id]);
  return { task, comments, dependencies, history };
}

async function setDependencies(db: Db, taskId: string, deps: string[]) {
  await db.query("delete from task_dependencies where task_id = $1", [taskId]);
  for (const d of deps) {
    if (d === taskId) throw invalid("A task cannot depend on itself.");
    const cycle = await one(db,
      `with recursive chain as (select depends_on_task_id as id from task_dependencies where task_id = $1
         union select d.depends_on_task_id from task_dependencies d join chain c on d.task_id = c.id)
       select 1 from chain where id = $2 limit 1`, [d, taskId]);
    if (cycle) throw invalid("This dependency would create a loop.");
    await db.query("insert into task_dependencies (task_id, depends_on_task_id) values ($1,$2)", [taskId, d]);
  }
}

export async function createTask(db: Db, user: SessionUser, raw: unknown) {
  if (!can(user, "tasks.create")) throw forbidden();
  const { depends_on, ...input } = taskInput.parse(raw);
  // Without view_all a user may only create tasks for themselves.
  if (!can(user, "tasks.view_all")) {
    input.assignee_user_id = user.id;
    input.assignee_role = null;
  }
  if (!input.assignee_user_id && !input.assignee_role) throw invalid("Choose an assignee.", { assignee_user_id: "Assign to a person or a team." });
  const d = input as Record<string, unknown>;
  const cols = Object.keys(d);
  const row = await one<{ id: string }>(db,
    `insert into tasks (${cols.join(",")}, created_by) values (${cols.map((_, i) => `$${i + 1}`).join(",")}, $${cols.length + 1}) returning id`,
    [...cols.map((c) => d[c]), user.id]);
  if (!row) throw forbidden();
  if (depends_on?.length) await setDependencies(db, row.id, depends_on);
  if (input.assignee_user_id && input.assignee_user_id !== user.id) {
    await db.query("insert into notifications (user_id, title, body, href) values ($1,$2,$3,$4)", [input.assignee_user_id, "Task assigned to you", input.title, `/tasks/${row.id}`]);
  }
  await audit(db, user, "create", "task", row.id, `Created task "${input.title}"`);
  return row;
}

const updateInput = taskInput.partial().extend({
  version: z.number().int().positive(),
  status: z.enum(["open", "in_progress", "blocked", "done", "cancelled"]).optional(),
  completion_evidence: zOptText(2000),
  evidence_document_id: zOptId,
});

export async function updateTask(db: Db, user: SessionUser, id: string, raw: unknown) {
  if (!can(user, "tasks.edit")) throw forbidden();
  const sent = (raw ?? {}) as Record<string, unknown>;
  const { version, depends_on, ...input } = updateInput.parse(raw);
  const before = await one<Record<string, unknown> & { version: number; status: string; source_type: string | null; source_id: string | null; title: string }>(
    db, "select * from tasks where id = $1 and archived_at is null", [id]);
  if (!before) throw notFound("Task");
  if (before.version !== version) throw stale();
  const data = input as Record<string, unknown>;
  const cols = Object.keys(data).filter((c) => c in sent && data[c] !== undefined);
  if (!can(user, "tasks.view_all") && (cols.includes("assignee_user_id") || cols.includes("assignee_role"))) {
    throw forbidden("Only task managers can reassign tasks.");
  }
  if (input.status === "done") {
    const open = await one(db,
      "select 1 from task_dependencies d join tasks p on p.id = d.depends_on_task_id where d.task_id = $1 and p.status not in ('done','cancelled') limit 1", [id]);
    if (open) throw conflict("This task depends on other tasks that are not finished yet.");
    // Workflow-generated tasks complete through the workflow so the stage and task never disagree.
    if (before.source_type === "onboarding_stage" && before.source_id && before.status !== "done") {
      const stage = await one<{ version: number }>(db, "select version from onboarding_stages where id = $1", [before.source_id]);
      if (!stage) throw forbidden();
      await stageAction(db, user, before.source_id, { action: "complete", version: stage.version, note: input.completion_evidence ?? null });
      return { id };
    }
  } else if (before.source_type === "onboarding_stage" && input.status && input.status !== before.status) {
    throw conflict("This task is driven by the onboarding workflow. Update the stage on the onboarding page.");
  }
  if (depends_on) await setDependencies(db, id, depends_on);
  const sets = cols.map((c, i) => `${c} = $${i + 3}`);
  if (input.status === "done") sets.push(`completed_at = now()`, `completed_by = '${user.id}'::uuid`);
  else if (input.status) sets.push("completed_at = null", "completed_by = null");
  const after = await one<Record<string, unknown>>(db,
    `update tasks set ${[...sets, "version = version + 1", "updated_at = now()"].join(", ")} where id = $1 and version = $2 returning *`,
    [id, version, ...cols.map((c) => data[c])]);
  if (!after) throw stale();
  const changes = diff(before, after, cols);
  if (changes) await audit(db, user, "update", "task", id, `Updated task "${after.title}"${input.status ? ` → ${input.status.replace("_", " ")}` : ""}`, changes);
  return { id };
}

export async function addComment(db: Db, user: SessionUser, taskId: string, body: string) {
  const row = await one<{ id: string }>(db, "insert into task_comments (task_id, author_id, body) values ($1,$2,$3) returning id", [taskId, user.id, body]);
  if (!row) throw notFound("Task");
  return row;
}
