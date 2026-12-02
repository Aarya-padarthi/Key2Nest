import Link from "next/link";
import type { Db } from "@/lib/db";
import { q, one } from "@/lib/db";
import { can, type SessionUser } from "@/lib/permissions";
import { lookups, opts } from "@/lib/page";
import { employeeHistory, getEmployee, getPersonnel } from "@/lib/services/employees";
import { listResource } from "@/lib/resources";
import { listDocuments } from "@/lib/services/documents";
import { employeeFields } from "@/lib/forms";
import { ActionButton, Badge, DataTable, FormButton } from "@/components/ui";
import { SecurityPanel, loadSecurity } from "@/components/security-panel";
import { fmt } from "@/lib/format";

/** Loads everything the viewer is allowed to see about one employee. Restricted parts come back empty. */
export async function loadProfile(db: Db, user: SessionUser, id: string) {
  const employee = await getEmployee(db, id);
  const own = user.employeeId === id;
  return {
    employee, own,
    personnel: await getPersonnel(db, id),
    licences: await listResource(db, "mlo_licences", "and t.employee_id = $1", [id]),
    training: await listResource(db, "training_records", "and t.employee_id = $1", [id]),
    access: await listResource(db, "system_access", "and t.employee_id = $1", [id]),
    stages: await q<{ id: string; name: string; status: string; kind: string; due_date: string | null }>(db,
      `select s.id, s.name, s.status, i.kind, s.due_date::text from onboarding_stages s join onboarding_instances i on i.id = s.instance_id where s.employee_id = $1 order by i.started_at, s.sort`, [id]),
    documents: can(user, "documents.view") ? await listDocuments(db, { entity: { type: "employee", id } }) : [],
    history: await employeeHistory(db, id),
    lookups: can(user, "employees.edit") ? await lookups(db) : null,
    security: await loadSecurity(db, user, id),
    onboardingState: (await one<{ s: string }>(db, "select employee_type_onboarding_state($1) as s", [employee.record_group]))?.s ?? "unconfigured",
  };
}

export function EmployeeProfile({ p, user }: { p: Awaited<ReturnType<typeof loadProfile>>; user: SessionUser }) {
  const e = p.employee;
  // Job category and reporting manager are retained in the database but not shown or sent to the browser.
  const formValues: Record<string, unknown> = { ...e };
  for (const hidden of ["job_category", "manager_id", "manager_name"]) delete formValues[hidden];
  const edit = can(user, "employees.edit") && !e.archived_at;
  const done = p.stages.filter((s) => s.kind === "onboarding" && ["completed", "skipped"].includes(s.status)).length;
  const total = p.stages.filter((s) => s.kind === "onboarding").length;
  return (
    <div className="stack">
      <div className="row">
        <Badge value={e.employment_status} />
        {e.archived_at && <span className="badge">Archived</span>}
        <span style={{ flex: 1 }} />
        {edit && p.lookups && (
          <FormButton label="Edit employee" variant="primary"
            spec={{ title: `Edit ${e.first_name} ${e.last_name}`, fields: employeeFields({ ...p.lookups, types: p.lookups.types.some((t) => t.value === e.record_group) ? p.lookups.types : [...p.lookups.types, { value: e.record_group, label: `${e.employee_type ?? e.record_group} (current)` }] }).filter((f) => !(["offboarding", "inactive"].includes(e.employment_status) && f.name === "employment_status")),
              url: `/api/employees/${e.id}`, method: "PATCH", extra: { version: e.version }, success: "Employee updated. Dependent views now show the new information." }}
            initial={formValues} />
        )}
        {can(user, "employees.archive") && !["offboarding", "inactive"].includes(e.employment_status) && !e.archived_at && (
          <ActionButton spec={{ label: "Start offboarding", variant: "danger", url: `/api/employees/${e.id}/offboard`, body: { version: e.version },
            confirm: `Start offboarding for ${e.first_name} ${e.last_name}? This sets their status to offboarding and generates the configured offboarding tasks. Portal access is revoked automatically when offboarding completes.`, success: "Offboarding started." }} />
        )}
        {can(user, "employees.archive") && e.employment_status === "inactive" && !e.archived_at && (
          <ActionButton spec={{ label: "Archive record", variant: "danger", method: "DELETE", url: `/api/employees/${e.id}`, confirm: "Archive this employee record? It is removed from the directory but retained with its history.", success: "Employee archived.", redirect: "/employees" }} />
        )}
      </div>
      <div className="grid cols-2">
        <section className="card">
          <h2>Directory information</h2>
          <dl className="dl">
            <dt>Employee ID</dt><dd><b>{e.employee_code}</b> <span className="muted small">(permanent)</span></dd>
            <dt>Name</dt><dd>{e.first_name} {e.last_name}{e.preferred_name ? ` (“${e.preferred_name}”)` : ""}</dd>
            <dt>Designation</dt><dd>{e.designation}</dd>
            <dt>Department</dt><dd>{e.department}</dd>
            <dt>Work email</dt><dd><a href={`mailto:${e.work_email}`}>{e.work_email}</a></dd>
            <dt>Work phone</dt><dd>{e.work_phone ?? "—"}</dd>
            <dt>Joining date</dt><dd>{fmt("date", e.joining_date)}</dd>
            <dt>NMLS ID</dt><dd>{e.nmls_id ?? "—"}</dd>
            <dt>Employee Type</dt><dd>{e.employee_type ?? e.record_group}</dd>
            <dt>Responsibilities</dt><dd>{e.responsibilities ?? "—"}</dd>
          </dl>
        </section>
        <section className="card">
          <div className="spread">
            <h2>Confidential personnel record</h2>
            {p.personnel && can(user, "personnel.edit") && (
              <FormButton small label="Edit" spec={{ title: "Confidential personnel record", url: `/api/employees/${e.id}/personnel`, method: "PATCH", extra: { version: p.personnel.version },
                intro: "Do not record SSNs, bank details, tax documents or government ID numbers here.",
                fields: [{ name: "personal_email", label: "Personal email", type: "email" }, { name: "personal_phone", label: "Personal phone" }, { name: "emergency_contact", label: "Emergency contact", wide: true }, { name: "confidential_notes", label: "Confidential notes", type: "textarea" }] }}
                initial={p.personnel} />
            )}
          </div>
          {p.personnel ? (
            <dl className="dl">
              <dt>Personal email</dt><dd>{p.personnel.personal_email ?? "—"}</dd>
              <dt>Personal phone</dt><dd>{p.personnel.personal_phone ?? "—"}</dd>
              <dt>Emergency contact</dt><dd>{p.personnel.emergency_contact ?? "—"}</dd>
              <dt>Notes</dt><dd>{p.personnel.confidential_notes ?? "—"}</dd>
            </dl>
          ) : <div className="empty"><b>Restricted</b>Confidential personnel details are visible only to authorised HR personnel and the employee.</div>}
        </section>
      </div>

      {p.lookups && p.stages.length === 0 && e.employment_status === "pending_start" && p.onboardingState === "unconfigured" && (
        <div className="notice warn" role="note"><b>Onboarding is not configured for the employee type “{e.employee_type ?? e.record_group}”.</b> No onboarding steps were generated for this employee. Assign a workflow to this type under Workflow Configuration, or mark onboarding as not required under Employee types.</div>
      )}
      {p.security && <SecurityPanel s={p.security} user={user} employeeId={e.id} />}

      {(p.stages.length > 0) && (
        <section className="card">
          <div className="spread"><h2>Onboarding &amp; offboarding</h2><Link href={`/onboarding/${e.id}`} className="btn sm">Open workflow</Link></div>
          {total > 0 && <div className="row" style={{ marginBottom: 8 }}><span className="progress" style={{ width: 220 }}><i style={{ width: `${(done / total) * 100}%` }} /></span><span className="small muted">{done} of {total} onboarding stages complete</span></div>}
          <ul className="list">{p.stages.map((s) => <li key={s.id}><span>{s.kind === "offboarding" && <span className="badge warn" style={{ marginRight: 6 }}>Offboarding</span>}{s.name}</span><span className="row">{s.due_date && <span className="small muted">Due {fmt("date", s.due_date)}</span>}<Badge value={s.status} /></span></li>)}</ul>
        </section>
      )}

      {(p.licences.length > 0 || can(user, "compliance.create")) && (
        <section>
          <div className="spread" style={{ marginBottom: 8 }}><h2>Licences</h2>
            {can(user, "compliance.create") && <FormButton small label="Add licence" spec={{ title: "Add MLO licence", url: "/api/r/mlo_licences", extra: { employee_id: e.id }, fields: licenceFields }} initial={{ status: "not_started", sponsorship_status: "not_requested", licence_type: "MLO" }} />}
          </div>
          <DataTable rows={p.licences} columns={[{ key: "state", label: "State" }, { key: "licence_type", label: "Type" }, { key: "licence_number", label: "Number" }, { key: "status", label: "Status", type: "badge" }, { key: "sponsorship_status", label: "Sponsorship", type: "badge" }, { key: "renewal_due_on", label: "Renewal due", type: "date" }]}
            edit={can(user, "compliance.edit") ? { spec: { title: "Edit licence", fields: licenceFields }, url: "/api/r/mlo_licences/{id}" } : undefined} empty="No licences recorded for this employee." />
        </section>
      )}

      {(p.training.length > 0 || can(user, "compliance.create")) && (
        <section>
          <div className="spread" style={{ marginBottom: 8 }}><h2>Training &amp; certifications</h2>
            {can(user, "compliance.create") && <FormButton small label="Add training" spec={{ title: "Add training record", url: "/api/r/training_records", extra: { employee_id: e.id }, fields: trainingFields }} initial={{ status: "required" }} />}
          </div>
          <DataTable rows={p.training} columns={[{ key: "name", label: "Training" }, { key: "status", label: "Status", type: "badge" }, { key: "due_on", label: "Due", type: "date" }, { key: "completed_on", label: "Completed", type: "date" }, { key: "expires_on", label: "Expires", type: "date" }]}
            edit={can(user, "compliance.edit") ? { spec: { title: "Edit training record", fields: trainingFields }, url: "/api/r/training_records/{id}" } : undefined} empty="No training recorded for this employee." />
        </section>
      )}

      {(edit || p.access.length > 0) && (
        <section>
          <div className="spread" style={{ marginBottom: 8 }}><h2>Assigned systems &amp; lender access</h2>
            {edit && <FormButton small label="Add access" spec={{ title: "Record system access", url: "/api/r/system_access", extra: { employee_id: e.id }, fields: accessFields, intro: "A record of what has been assigned. The portal does not provision or revoke access in other systems." }} initial={{ status: "requested", access_type: "system" }} />}
          </div>
          <DataTable rows={p.access} columns={[{ key: "system_name", label: "System" }, { key: "access_type", label: "Type", type: "badge" }, { key: "status", label: "Status", type: "badge" }, { key: "granted_on", label: "Granted", type: "date" }, { key: "notes", label: "Notes", hideSm: true }]}
            edit={edit ? { spec: { title: "Edit system access", fields: accessFields }, url: "/api/r/system_access/{id}" } : undefined} empty="No system access recorded." />
        </section>
      )}

      {can(user, "documents.view") && (
        <section className="card">
          <div className="spread"><h2>Linked documents</h2>
            {e.personnel_folder_id && can(user, "personnel.view") && <Link className="btn sm" href={`/documents?folder=${e.personnel_folder_id}`}>Open personnel folder</Link>}
          </div>
          {p.documents.length === 0 ? <p className="muted">No documents you can access are linked to this employee.</p> : (
            <ul className="list">{p.documents.map((d) => <li key={d.id}><Link href={`/documents/${d.id}`}>{d.title}</Link><span className="small muted">{d.folder_path}</span></li>)}</ul>
          )}
        </section>
      )}

      {p.history.length > 0 && (
        <section className="card">
          <h2>Activity history</h2>
          <ul className="list">{p.history.map((h) => <li key={h.id}><span>{h.summary}</span><span className="small muted nowrap">{h.actor_label ?? "system"} · {fmt("datetime", h.at)}</span></li>)}</ul>
        </section>
      )}
    </div>
  );
}

const LICENCE_STATUS = opts(["not_started", "pending", "active", "expired", "surrendered", "withdrawn"]);
export const licenceFields = [
  { name: "state", label: "State", required: true, placeholder: "TX", help: "Two-letter code" },
  { name: "licence_type", label: "Licence type", required: true },
  { name: "licence_number", label: "Licence number" },
  { name: "status", label: "Status", type: "select" as const, options: LICENCE_STATUS, required: true },
  { name: "sponsorship_status", label: "Sponsorship", type: "select" as const, options: opts(["not_requested", "requested", "approved", "removed"]), required: true },
  { name: "issued_on", label: "Issued on", type: "date" as const },
  { name: "renewal_due_on", label: "Renewal due on", type: "date" as const },
  { name: "notes", label: "Notes", type: "textarea" as const },
];
export const trainingFields = [
  { name: "name", label: "Training / certification", required: true },
  { name: "status", label: "Status", type: "select" as const, options: opts(["required", "in_progress", "completed", "expired", "waived"]), required: true },
  { name: "due_on", label: "Due on", type: "date" as const },
  { name: "completed_on", label: "Completed on", type: "date" as const },
  { name: "expires_on", label: "Expires on", type: "date" as const },
  { name: "notes", label: "Notes", type: "textarea" as const },
];
const accessFields = [
  { name: "system_name", label: "System or lender", required: true },
  { name: "access_type", label: "Type", type: "select" as const, options: opts(["system", "lender"]), required: true },
  { name: "status", label: "Status", type: "select" as const, options: opts(["requested", "granted", "revoked"]), required: true },
  { name: "granted_on", label: "Granted on", type: "date" as const },
  { name: "notes", label: "Notes", type: "textarea" as const },
];
