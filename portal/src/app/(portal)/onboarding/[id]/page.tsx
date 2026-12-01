import Link from "next/link";
import { notFound } from "next/navigation";
import { pageCtx } from "@/lib/page";
import { can } from "@/lib/permissions";
import { AppError } from "@/lib/errors";
import { getOnboarding } from "@/lib/services/workflows";
import { PageHead, Pending } from "@/components/page";
import { ActionButton, Badge } from "@/components/ui";
import { fmt } from "@/lib/format";

export const metadata = { title: "Onboarding workflow" };

/** `id` is the Employee's stable id, so the page stays correct however lists are sorted or filtered. */
export default async function OnboardingDetail({ params }: { params: Promise<{ id: string }> }) {
  const { user, run } = await pageCtx();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const data = await run((db) => getOnboarding(db, id)).catch((e) => { if (e instanceof AppError && e.status === 404) notFound(); throw e; });
  const { emp, instances, stages } = data;
  return (
    <>
      <PageHead title={`Onboarding — ${emp.name}`} crumbs={[{ label: "Onboarding", href: can(user, "onboarding.view") ? "/onboarding" : undefined }]}
        description={`${emp.designation} · ${emp.employee_code}`} actions={can(user, "employees.view") && <Link className="btn" href={`/employees/${emp.id}`}>Employee profile</Link>} />
      <div className="stack">
        {instances.map((inst) => {
          const mine = stages.filter((s) => s.instance_id === inst.id);
          const names = Object.fromEntries(mine.map((s) => [s.stage_key, s.name]));
          const done = mine.filter((s) => ["completed", "skipped"].includes(s.status)).length;
          return (
            <section key={inst.id} className="card">
              <div className="spread"><h2 style={{ textTransform: "capitalize" }}>{inst.kind}: {inst.workflow}</h2><Badge value={inst.status} /></div>
              {inst.config_status === "pending_configuration" && <Pending>This workflow uses placeholder stages until the Key2Nest onboarding SOP details are confirmed by management.</Pending>}
              <div className="row" style={{ margin: "12px 0" }}><span className="progress" style={{ width: 260 }}><i style={{ width: `${mine.length ? (done / mine.length) * 100 : 0}%` }} /></span><span className="small muted">{done} of {mine.length} stages complete · started {fmt("date", new Date(inst.started_at).toISOString())}</span></div>
              {mine.map((s) => {
                const act = can(user, "onboarding.edit") || s.owner_role === user.role;
                const url = `/api/onboarding/stages/${s.id}`;
                const body = (action: string) => ({ action, version: s.version });
                return (
                  <div key={s.id} className={`stage ${s.status}`}>
                    <div className="spread">
                      <div><h3>{s.name}</h3><span className="small muted">Owner: {s.owner_name}{s.due_date ? ` · Due ${fmt("date", s.due_date)}` : " · No due date"}{s.depends_on.length ? ` · After: ${s.depends_on.map((d) => names[d] ?? d).join(", ")}` : ""}</span></div>
                      <div className="row">
                        <Badge value={s.status} />
                        {act && inst.status === "in_progress" && <>
                          {s.status === "ready" && <ActionButton small spec={{ label: "Start", url, body: body("start"), success: "Stage started." }} />}
                          {["ready", "in_progress"].includes(s.status) && <ActionButton small spec={{ label: "Complete", variant: "primary", url, body: body("complete"), prompt: { name: "note", label: "Completion note / evidence (optional)" }, success: "Stage completed. Dependent stages and tasks were updated." }} />}
                          {["ready", "in_progress"].includes(s.status) && <ActionButton small spec={{ label: "Raise exception", variant: "danger", url, body: body("exception"), prompt: { name: "note", label: "What is blocking this stage?", required: true }, success: "Exception recorded." }} />}
                          {s.status === "exception" && <ActionButton small spec={{ label: "Resolve exception", url, body: body("resolve"), success: "Exception resolved; stage back in progress." }} />}
                          {can(user, "onboarding.manage") && !["completed", "skipped"].includes(s.status) && <ActionButton small spec={{ label: "Skip", url, body: body("skip"), prompt: { name: "note", label: "Reason for skipping", required: true }, confirm: "Skip this stage? Dependent stages will be unblocked.", success: "Stage skipped." }} />}
                        </>}
                      </div>
                    </div>
                    {s.description && <p className="small" style={{ margin: "6px 0 0" }}>{s.description}</p>}
                    {s.completion_criteria && <p className="small muted" style={{ margin: "4px 0 0" }}>Completion criteria: {s.completion_criteria}</p>}
                    {s.required_documents.length > 0 && <p className="small muted" style={{ margin: "4px 0 0" }}>Required documents: {s.required_documents.join("; ")}</p>}
                    {s.status === "exception" && s.exception_note && <div className="notice err" style={{ marginTop: 8 }}>Exception: {s.exception_note}</div>}
                    {s.status === "skipped" && s.exception_note && <p className="small muted" style={{ margin: "4px 0 0" }}>Skipped: {s.exception_note}</p>}
                    {s.completed_at && <p className="small muted" style={{ margin: "4px 0 0" }}>Completed by {s.completed_by_name ?? "—"} on {fmt("datetime", s.completed_at)}{s.completion_note ? ` — ${s.completion_note}` : ""}</p>}
                  </div>
                );
              })}
            </section>
          );
        })}
      </div>
    </>
  );
}
