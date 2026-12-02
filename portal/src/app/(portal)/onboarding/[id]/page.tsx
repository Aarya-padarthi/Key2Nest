import Link from "next/link";
import { notFound } from "next/navigation";
import { pageCtx } from "@/lib/page";
import { can } from "@/lib/permissions";
import { AppError } from "@/lib/errors";
import { getOnboarding } from "@/lib/services/workflows";
import { PageHead } from "@/components/page";
import { STEP_STATUS } from "@/lib/labels";
import { ActionButton, Badge } from "@/components/ui";
import { fmt } from "@/lib/format";

export const metadata = { title: "Onboarding" };


/** `id` is the Employee's stable id, so the page stays correct however lists are sorted or filtered. */
export default async function OnboardingDetail({ params }: { params: Promise<{ id: string }> }) {
  const { user, run } = await pageCtx();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const data = await run((db) => getOnboarding(db, id)).catch((e) => { if (e instanceof AppError && e.status === 404) notFound(); throw e; });
  const { emp, instances, stages } = data;
  return (
    <>
      <PageHead title={`Onboarding — ${emp.name}`} crumbs={[{ label: can(user, "onboarding.view") ? "People" : "My Profile", href: can(user, "onboarding.view") ? "/employees" : "/profile" }, ...(can(user, "onboarding.view") ? [{ label: "MLO onboarding", href: "/onboarding" }] : [])]}
        description={`${emp.designation} · ${emp.employee_code}`} actions={can(user, "employees.view") && <Link className="btn" href={`/employees/${emp.id}`}>Employee profile</Link>} />
      <div className="stack">
        {instances.map((inst) => {
          const mine = stages.filter((s) => s.instance_id === inst.id);
          const names = Object.fromEntries(mine.map((s) => [s.stage_key, s.name]));
          const done = mine.filter((s) => ["completed", "skipped"].includes(s.status)).length;
          const gate = mine.filter((s) => s.in_cleared);
          const cleared = gate.length > 0 && gate.every((s) => ["completed", "skipped"].includes(s.status));
          return (
            <section key={inst.id} className="card">
              <div className="spread"><h2>{inst.workflow}</h2><span className="row">{cleared && <span className="badge ok">Cleared</span>}<Badge value={inst.status} /></span></div>
              {inst.config_status === "pending_configuration" && <div className="notice warn" role="note" style={{ marginTop: 8 }}><b>Draft procedure.</b> These steps follow the onboarding SOP, which is still a draft awaiting management approval.</div>}
              <div className="row" style={{ margin: "12px 0" }}><span className="progress" style={{ width: 260 }}><i style={{ width: `${mine.length ? (done / mine.length) * 100 : 0}%` }} /></span><span className="small muted">{done} of {mine.length} steps done · started {fmt("date", new Date(inst.started_at).toISOString())}</span></div>
              {mine.map((s) => {
                const act = can(user, "onboarding.edit") || s.owner_role === user.role;
                const url = `/api/onboarding/stages/${s.id}`;
                const body = (action: string) => ({ action, version: s.version });
                const open = ["ready", "in_progress", "waiting"].includes(s.status);
                return (
                  <div key={s.id} className={`stage ${s.status}`}>
                    <div className="spread">
                      <div><h3>{s.name}</h3><span className="small muted">Owner: {s.owner_label ?? s.owner_name}{s.due_date ? ` · Due ${fmt("date", s.due_date)}` : ""}{s.depends_on.length ? ` · After: ${s.depends_on.map((d) => (names[d] ?? d).split(" · ")[0]).join(", ")}` : ""}</span></div>
                      <div className="row">
                        <span className={`badge ${STEP_STATUS[s.status]?.[1] ?? ""}`}>{STEP_STATUS[s.status]?.[0] ?? s.status}</span>
                        {act && inst.status === "in_progress" && <>
                          {["ready", "waiting"].includes(s.status) && <ActionButton small spec={{ label: "In progress", url, body: body("start"), success: "Step in progress." }} />}
                          {["ready", "in_progress"].includes(s.status) && <ActionButton small spec={{ label: "Waiting", url, body: body("wait"), prompt: { name: "note", label: "Waiting on whom? (optional)" }, success: "Marked as waiting." }} />}
                          {open && <ActionButton small spec={{ label: "Done", variant: "primary", url, body: body("complete"), prompt: { name: "note", label: "Note (optional)" }, confirm: s.completion_criteria ? `Done when: ${s.completion_criteria}` : undefined, success: "Step done." }} />}
                          {open && <ActionButton small spec={{ label: "Blocked", variant: "danger", url, body: body("exception"), prompt: { name: "note", label: "What is blocking this step?", required: true }, success: "Marked as blocked." }} />}
                          {s.status === "exception" && <ActionButton small spec={{ label: "Unblock", url, body: body("resolve"), success: "Step back in progress." }} />}
                          {can(user, "onboarding.manage") && !["completed", "skipped"].includes(s.status) && <ActionButton small spec={{ label: "N/A", url, body: body("skip"), prompt: { name: "note", label: "Why does this step not apply?", required: true }, success: "Marked as not applicable." }} />}
                        </>}
                      </div>
                    </div>
                    {s.description && <p className="small" style={{ margin: "6px 0 0" }}>{s.description}</p>}
                    {s.completion_criteria && <p className="small muted" style={{ margin: "4px 0 0" }}>Done when: {s.completion_criteria}</p>}
                    {["exception", "waiting", "skipped"].includes(s.status) && s.exception_note && <p className="small" style={{ margin: "4px 0 0", color: s.status === "exception" ? "var(--err)" : undefined }}>{STEP_STATUS[s.status]?.[0]}: {s.exception_note}</p>}
                    {s.completed_at && <p className="small muted" style={{ margin: "4px 0 0" }}>Done by {s.completed_by_name ?? "—"} on {fmt("datetime", s.completed_at)}{s.completion_note ? ` — ${s.completion_note}` : ""}</p>}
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
