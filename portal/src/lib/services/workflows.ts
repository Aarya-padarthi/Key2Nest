import "server-only";
import { q, one, type Db } from "../db";
import { audit } from "../audit";
import { conflict, forbidden, invalid, notFound, stale } from "../errors";
import { can, type SessionUser } from "../permissions";

type Stage = {
  id: string; instance_id: string; employee_id: string; stage_key: string; name: string; owner_role: string;
  depends_on: string[]; status: string; version: number; due_date: string | null;
};

/**
 * Creates the workflow instance for an employee from the active template that applies to
 * their job category. Idempotent: repeating the call never creates a second instance.
 */
export async function startWorkflow(db: Db, user: SessionUser, employeeId: string, kind: "onboarding" | "offboarding") {
  const emp = await one<{ job_category: string; employee_code: string; first_name: string; last_name: string; joining_date: string | null }>(
    db, "select job_category, employee_code, first_name, last_name, joining_date::text from employees where id = $1", [employeeId]);
  if (!emp) throw notFound("Employee");
  const tpl = await one<{ id: string; name: string }>(
    db, "select id, name from workflow_templates where kind = $1 and is_active and $2 = any(applies_to) order by created_at limit 1", [kind, emp.job_category]);
  if (!tpl) return null; // no workflow configured for this job category — nothing is invented
  const inst = await one<{ id: string }>(
    db,
    `insert into onboarding_instances (employee_id, template_id, kind) values ($1,$2,$3)
     on conflict (employee_id, template_id) do nothing returning id`,
    [employeeId, tpl.id, kind]);
  if (!inst) return null; // already started
  await db.query(
    `insert into onboarding_stages (instance_id, employee_id, stage_key, name, description, owner_role, sort, depends_on, required_documents, completion_criteria, due_date)
     select $1, $2, stage_key, name, description, owner_role, sort, depends_on, required_documents, completion_criteria,
       case when due_offset_days is null then null
            else (case when $4 = 'onboarding' then coalesce($3::date, current_date) else current_date end) + due_offset_days end
     from workflow_template_stages where template_id = $5 and is_active`,
    [inst.id, employeeId, emp.joining_date, kind, tpl.id]);
  await audit(db, user, "workflow.start", "employee", employeeId, `Started ${kind} workflow "${tpl.name}" for ${emp.employee_code}`);
  await advance(db, user, inst.id);
  return inst.id;
}

/** Unblocks stages whose dependencies are met, creates their tasks and closes the instance when all stages are done. */
export async function advance(db: Db, user: SessionUser, instanceId: string) {
  const stages = await q<Stage & { employee_code: string; emp_name: string; kind: string }>(
    db,
    `select s.*, e.employee_code, e.first_name || ' ' || e.last_name as emp_name, i.kind
     from onboarding_stages s join employees e on e.id = s.employee_id join onboarding_instances i on i.id = s.instance_id
     where s.instance_id = $1 order by s.sort`, [instanceId]);
  const done = new Set(stages.filter((s) => ["completed", "skipped"].includes(s.status)).map((s) => s.stage_key));
  for (const s of stages) {
    if (s.status !== "blocked" || !s.depends_on.every((d) => done.has(d))) continue;
    await db.query("update onboarding_stages set status = 'ready', version = version + 1, updated_at = now() where id = $1", [s.id]);
    await db.query(
      `insert into tasks (title, description, assignee_role, module, source_type, source_id, related_employee_id, due_date, created_by, priority)
       values ($1,$2,$3,'onboarding','onboarding_stage',$4,$5,$6,$7,'normal')
       on conflict (source_type, source_id) where source_type is not null do nothing`,
      [`${s.kind === "offboarding" ? "Offboarding" : "Onboarding"}: ${s.name} — ${s.emp_name} (${s.employee_code})`,
        `Generated automatically from the ${s.kind} workflow.`, s.owner_role, s.id, s.employee_id, s.due_date, user.id]);
    await db.query(
      `insert into notifications (user_id, title, body, href)
       select u.id, $1, $2, $3 from user_directory u where u.role = $4`,
      [`New ${s.kind} task: ${s.name}`, `${s.emp_name} (${s.employee_code})`, `/onboarding/${s.employee_id}`, s.owner_role]);
  }
  if (stages.length && stages.every((s) => done.has(s.stage_key))) {
    const closed = await one<{ employee_id: string; kind: string }>(
      db, "update onboarding_instances set status = 'completed', completed_at = now() where id = $1 and status = 'in_progress' returning employee_id, kind", [instanceId]);
    if (closed) {
      await audit(db, user, "workflow.complete", "employee", closed.employee_id, `Completed ${closed.kind} workflow`);
      if (closed.kind === "offboarding") {
        // Runs through a definer function so the owner of the last stage can close the record.
        await db.query("select finish_offboarding($1)", [closed.employee_id]);
      }
    }
  }
}

const TRANSITIONS: Record<string, { from: string[]; to: string }> = {
  start: { from: ["ready"], to: "in_progress" },
  complete: { from: ["ready", "in_progress"], to: "completed" },
  exception: { from: ["ready", "in_progress"], to: "exception" },
  resolve: { from: ["exception"], to: "in_progress" },
  skip: { from: ["blocked", "ready", "in_progress", "exception"], to: "skipped" },
};

export async function stageAction(
  db: Db, user: SessionUser, stageId: string,
  input: { action: keyof typeof TRANSITIONS; version: number; note?: string | null },
) {
  const s = await one<Stage>(db, "select * from onboarding_stages where id = $1", [stageId]);
  if (!s) throw notFound("Onboarding stage");
  const isOwner = s.owner_role === user.role;
  if (!can(user, "onboarding.edit") && !isOwner) throw forbidden();
  if (input.action === "skip" && !can(user, "onboarding.manage")) throw forbidden("Only an onboarding manager can skip a stage.");
  if ((input.action === "exception" || input.action === "skip") && !input.note) throw invalid("A note is required.", { note: "Explain the exception or reason." });
  if (s.version !== input.version) throw stale();
  const t = TRANSITIONS[input.action];
  if (!t.from.includes(s.status)) {
    throw conflict(s.status === "blocked" ? "This stage is waiting on earlier stages." : `This stage is already ${s.status.replace("_", " ")}.`);
  }
  const done = t.to === "completed";
  const row = await one(db,
    `update onboarding_stages set status = $3, version = version + 1, updated_at = now(),
       exception_note = case when $3 = 'exception' or $3 = 'skipped' then $4 when $3 = 'in_progress' then null else exception_note end,
       completion_note = case when $5 then $4 else completion_note end,
       completed_by = case when $5 then $6::uuid else completed_by end,
       completed_at = case when $5 then now() else completed_at end
     where id = $1 and version = $2 returning id`,
    [stageId, input.version, t.to, input.note ?? null, done, user.id]);
  if (!row) throw stale();
  // The linked task mirrors the stage so nobody maintains a second tracker.
  const taskStatus = { completed: "done", skipped: "cancelled", in_progress: "in_progress", exception: "blocked" }[t.to];
  await db.query(
    `update tasks set status = $2, version = version + 1, updated_at = now(),
       completed_at = case when $2 = 'done' then now() else null end,
       completed_by = case when $2 = 'done' then $3::uuid else null end,
       completion_evidence = case when $2 = 'done' then coalesce($4, completion_evidence) else completion_evidence end
     where source_type = 'onboarding_stage' and source_id = $1`,
    [stageId, taskStatus, user.id, input.note ?? null]);
  await audit(db, user, `stage.${input.action}`, "employee", s.employee_id, `Onboarding stage "${s.name}" → ${t.to.replace("_", " ")}`, input.note ? { note: input.note } : null);
  await advance(db, user, s.instance_id);
}

export type StageRow = {
  id: string; instance_id: string; employee_id: string; stage_key: string; name: string; description: string | null; owner_role: string; owner_name: string;
  depends_on: string[]; required_documents: string[]; completion_criteria: string | null; due_date: string | null; status: string;
  exception_note: string | null; completion_note: string | null; completed_at: string | null; completed_by_name: string | null; version: number;
};

/** Workflow instances and stages for one employee, keyed by the employee's stable id. */
export async function getOnboarding(db: Db, employeeId: string) {
  const emp = await one<{ id: string; employee_code: string; name: string; designation: string }>(
    db, "select id, employee_code, first_name || ' ' || last_name as name, designation from employees where id = $1", [employeeId]);
  const instances = await q<{ id: string; kind: string; status: string; workflow: string; config_status: string; started_at: string; completed_at: string | null }>(db,
    `select i.id, i.kind, i.status, t.name as workflow, t.config_status, i.started_at, i.completed_at
     from onboarding_instances i join workflow_templates t on t.id = i.template_id where i.employee_id = $1 order by i.started_at`, [employeeId]);
  const stages = await q<StageRow>(db,
    `select s.id, s.instance_id, s.employee_id, s.stage_key, s.name, s.description, s.owner_role, s.depends_on, s.required_documents, s.completion_criteria,
       s.due_date::text as due_date, s.status, s.exception_note, s.completion_note, s.completed_at, s.version,
       (select name from roles r where r.key = s.owner_role) as owner_name,
       (select display_name from user_directory u where u.id = s.completed_by) as completed_by_name
     from onboarding_stages s where s.employee_id = $1 order by s.sort, s.name`, [employeeId]);
  if (!emp || instances.length === 0) throw notFound("Onboarding workflow");
  return { emp, instances, stages };
}
