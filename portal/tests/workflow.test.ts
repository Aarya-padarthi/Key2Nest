import { describe, expect, it, beforeAll } from "vitest";
import { admin, asUser, empId, login, makeLoanOfficer, newEmployee, row, unique, type Client } from "./helpers";
import { startServer } from "./global-setup";

let hr: Client, ops: Client, it_: Client, comp: Client, emp: Client, superAdmin: Client, founder: Client, mlo: Client;
beforeAll(async () => {
  [hr, ops, it_, comp, emp, superAdmin, founder, mlo] = await Promise.all(["hradmin", "opsadmin", "opsadmin", "opsadmin", "mlo2", "superadmin", "founder", "mlo"].map(login));
});
let permissionRows = 0;
beforeAll(async () => { permissionRows = (await admin.query("select count(*)::int as n from role_permissions")).rows[0].n; });
const stagesOf = async (c: Client, id: string) => (await c.get(`/api/onboarding/${id}`)).data.stages as { id: string; stage_key: string; status: string; version: number; employee_id: string; owner_role: string }[];

describe("Single-entry employee workflow (AC9–AC12, AC19)", () => {
  let id = "", code = "";
  const input = newEmployee();

  it("1–2. an administrator creates an employee and the backend issues a permanent Employee ID", async () => {
    const before = (await hr.get("/api/metrics/people")).data.find((m: any) => m.label === "Starting soon").value;
    const res = await hr.send("POST", "/api/employees", input);
    expect(res.status).toBe(200);
    ({ id, employee_code: code } = res.data);
    expect(code).toMatch(/^K2N-E-\d{4}$/);
    expect(res.data.onboarding_started).toBe(true);
    // 8. module figures are live aggregates
    const after = (await hr.get("/api/metrics/people")).data.find((m: any) => m.label === "Starting soon").value;
    expect(after).toBe(before + 1);
  });
  it("3. the employee appears in the directory for authorised users", async () => {
    for (const c of [founder, ops, superAdmin]) expect((await c.get("/api/employees")).data.some((e: any) => e.id === id && e.employee_code === code)).toBe(true);
    // …and stays invisible to Loan Officers, who see only their own record.
    expect((await emp.get("/api/employees")).data.some((e: any) => e.id === id)).toBe(false);
  });
  it("4–5. onboarding stages and the first tasks were generated for the owning teams", async () => {
    const stages = await stagesOf(hr, id);
    // The twelve steps of the onboarding SOP, in order.
    expect(stages.map((s) => s.stage_key)).toEqual(["s1a", "s1b", "s2", "s3", "s4", "s5a", "s5b", "s6", "s7", "s8", "s9", "s10"]);
    expect(stages.filter((s) => s.status === "blocked").map((s) => s.stage_key)).toEqual(["s6", "s7", "s9"]); // 6 after 1B; 7 after 5A+5B; 9 after 1–8
    expect(stages.filter((s) => s.status === "ready")).toHaveLength(9);
    const tasks = (await admin.query("select assignee_role, status from tasks where related_employee_id = $1", [id])).rows;
    expect(tasks).toHaveLength(9);
    expect(tasks.every((t) => t.assignee_role === "admin" && t.status === "open")).toBe(true);
    expect((await it_.get("/api/tasks")).data.some((t: any) => t.related_employee_id === id)).toBe(true);
  });
  it("6. applicable compliance records were initialised", async () => {
    const t = (await comp.get("/api/r/training_records")).data.filter((r: any) => r.employee_id === id);
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({ name: "BSA/AML Training", status: "required" });
  });
  it("7. a document location reference was linked", async () => {
    const f = await row<{ path: string; access_module: string }>("select f.path, f.access_module from employees e join folders f on f.id = e.personnel_folder_id where e.id = $1", [id]);
    expect(f).toEqual({ path: `01_People_and_Onboarding/Personnel_Records/${code}`, access_module: "personnel" });
  });
  it("9–10. an update to the employee is reflected in every dependent view", async () => {
    const created = await it_.send("POST", "/api/access/users", { employee_id: id, role: "loan_officer", status: "active" });
    expect(created.status).toBe(200);
    const cur = (await hr.get(`/api/employees/${id}`)).data;
    const res = await hr.send("PATCH", `/api/employees/${id}`, { version: cur.version, last_name: "Renamed-Person", department: "Processing" });
    expect(res.status).toBe(200);
    expect(res.data.employee_code).toBe(code); // the permanent ID never changes
    expect(res.data.employment_status).toBe("pending_start"); // unsent fields are untouched
    expect((await hr.get("/api/employees")).data.find((e: any) => e.id === id).last_name).toBe("Renamed-Person");
    expect((await it_.get("/api/tasks")).data.find((t: any) => t.related_employee_id === id).employee_name).toBe("Test Renamed-Person");
    expect((await comp.get("/api/r/training_records")).data.find((r: any) => r.employee_id === id).employee_name).toBe("Test Renamed-Person");
    expect((await hr.get(`/api/onboarding/${id}`)).data.emp.name).toBe("Test Renamed-Person");
    expect((await it_.get("/api/access/users")).data.find((u: any) => u.id === created.data.id).display_name).toBe("Test Renamed-Person");
    expect((await founder.get("/api/search?q=Renamed-Person")).data[0]).toMatchObject({ type: "Employee", title: "Test Renamed-Person" });
    expect((await emp.get("/api/search?q=Renamed-Person")).data).toEqual([]);
    expect(await (await hr.raw("/onboarding")).text()).toContain("Test Renamed-Person");
  });
  it("11. the audit trail captured who did what", async () => {
    const audit = (await admin.query("select action, actor_label, changes from audit_log where entity_type = 'employee' and entity_id = $1 order by id", [id])).rows;
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(["workflow.start", "create", "update"]));
    const upd = audit.find((a) => a.action === "update");
    expect(upd.actor_label).toBe("synthetic.hradmin@key2nesthomeloans.com");
    expect(upd.changes.last_name).toEqual({ from: input.last_name, to: "Renamed-Person" });
    expect((await hr.get(`/api/employees/${id}`)).status).toBe(200);
  });
  it("12. unauthorised users can neither view restricted parts nor edit", async () => {
    const cur = (await hr.get(`/api/employees/${id}`)).data;
    expect((await emp.send("PATCH", `/api/employees/${id}`, { version: cur.version, designation: "CEO" })).status).toBe(403);
    expect((await emp.get(`/api/employees/${id}/personnel`)).status).toBe(403);
    expect((await emp.get(`/api/onboarding/${id}`)).status).toBe(404);
    expect((await emp.send("DELETE", `/api/employees/${id}`)).status).toBe(403);
    expect((await emp.get(`/api/employees/${id}`)).status).toBe(404);
    expect((await founder.send("PATCH", `/api/employees/${id}`, { version: cur.version, designation: "CEO" })).status).toBe(403); // founders read, they do not administer
  });
  it("AC9. records persist across a fresh application process", async () => {
    const second = await startServer(3101);
    try {
      const res = await fetch(`http://localhost:3101/api/employees/${id}`, { headers: { cookie: `k2n_session=${hr.token}` } });
      expect(res.status).toBe(200);
      expect((await res.json()).data).toMatchObject({ employee_code: code, last_name: "Renamed-Person" });
    } finally {
      second.kill();
    }
  });
  it("the audit trail cannot be altered or deleted by the application", async () => {
    await expect(asUser(superAdmin.userId, (c) => c.query("update audit_log set summary = 'x'"))).rejects.toThrow(/permission denied/);
    await expect(asUser(superAdmin.userId, (c) => c.query("delete from audit_log"))).rejects.toThrow(/permission denied/);
    await expect(asUser(superAdmin.userId, (c) => c.query("delete from employees"))).rejects.toThrow(/permission denied/);
  });
});

describe("AC11 — onboarding stays attached to the right employee", () => {
  it("completing one employee's stage never touches another's, whatever the list order", async () => {
    const a = (await hr.send("POST", "/api/employees", newEmployee({ last_name: "Zeta-A" }))).data.id;
    const b = (await hr.send("POST", "/api/employees", newEmployee({ last_name: "Alpha-B" }))).data.id;
    const [sa, sb] = [await stagesOf(hr, a), await stagesOf(hr, b)];
    expect(sa.every((s) => s.employee_id === a) && sb.every((s) => s.employee_id === b)).toBe(true);
    const doc = sa.find((s) => s.stage_key === "s1b")!;
    expect((await hr.send("POST", `/api/onboarding/stages/${doc.id}`, { action: "complete", version: doc.version, note: "filed" })).status).toBe(200);
    // rename so the directory order of A and B flips, then re-read by stable id
    const cur = (await hr.get(`/api/employees/${a}`)).data;
    await hr.send("PATCH", `/api/employees/${a}`, { version: cur.version, last_name: "Aardvark-A" });
    const [sa2, sb2] = [await stagesOf(hr, a), await stagesOf(hr, b)];
    expect(sa2.find((s) => s.stage_key === "s1b")!.status).toBe("completed");
    expect(sa2.find((s) => s.stage_key === "s6")!.status).toBe("ready"); // lender introductions start once sponsorship is approved
    expect(sb2.map((s) => s.status)).toEqual(sb.map((s) => s.status)); // B untouched
    const task = await row<{ status: string }>("select status from tasks where source_id = $1", [doc.id]);
    expect(task.status).toBe("done");
  });
  it("runs the SOP workflow end to end: statuses, named owners, dependencies, Cleared and completion", async () => {
    const id = (await hr.send("POST", "/api/employees", newEmployee())).data.id;
    let s = await stagesOf(hr, id);
    const by = (k: string) => s.find((x) => x.stage_key === k)! as any;
    const act = async (c: Client, key: string, action: string, note?: string) => {
      s = await stagesOf(hr, id);
      return c.send("POST", `/api/onboarding/stages/${by(key).id}`, { action, version: by(key).version, note });
    };
    const data = (await hr.get(`/api/onboarding/${id}`)).data;
    expect(data.instances[0]).toMatchObject({ workflow: "MLO Onboarding — SOP v0.1 (draft)", config_status: "pending_configuration" }); // a draft, not confirmed policy
    expect(Object.fromEntries(data.stages.map((x: any) => [x.stage_key, x.owner_label]))).toMatchObject({ s1a: "Admin", s3: "Partners / Admin", s7: "Training team", s8: "Operations Lead", s9: "Assigned mentor" });
    expect(data.stages.every((x: any) => x.due_date === null)).toBe(true); // no completion targets are invented
    expect(data.stages.filter((x: any) => x.in_cleared).map((x: any) => x.stage_key)).toEqual(["s1a", "s1b", "s2", "s3", "s4", "s5a", "s5b", "s6", "s7", "s8"]);
    // a step waiting on earlier steps cannot be completed early
    expect((await act(hr, "s9", "complete")).status).toBe(409);
    expect((await act(hr, "s6", "complete")).status).toBe(409);
    // Blocked needs an explanation and blocks the linked task; Waiting is its own status
    expect((await act(hr, "s2", "exception")).status).toBe(422);
    expect((await act(hr, "s2", "exception", "form not returned")).status).toBe(200);
    expect((await row<{ status: string }>("select status from tasks where source_id = $1", [by("s2").id])).status).toBe("blocked");
    expect((await act(hr, "s2", "resolve")).status).toBe(200);
    expect((await act(hr, "s3", "wait", "waiting on the MLO to sign")).status).toBe(200);
    s = await stagesOf(hr, id);
    expect(by("s3").status).toBe("waiting");
    expect((await act(hr, "s3", "complete")).status).toBe(200);
    expect((await act(hr, "s2", "complete")).status).toBe(200);
    // completing from the generated task keeps step and task in step
    const task = (await it_.get("/api/tasks")).data.find((t: any) => t.related_employee_id === id && t.title.includes("5A · ARIVE access"));
    expect((await emp.send("PATCH", `/api/tasks/${task.id}`, { version: task.version, status: "done" })).status).toBe(404); // not a Loan Officer's task
    expect((await it_.send("PATCH", `/api/tasks/${task.id}`, { version: task.version, status: "done", completion_evidence: "invitation accepted" })).status).toBe(200);
    s = await stagesOf(hr, id);
    expect(by("s5a").status).toBe("completed");
    expect(by("s7").status).toBe("blocked"); // still needs 5B
    expect((await act(hr, "s5b", "complete")).status).toBe(200);
    s = await stagesOf(hr, id);
    expect(by("s7").status).toBe("ready");
    expect((await act(hr, "s1b", "complete", "approved in every state")).status).toBe(200);
    s = await stagesOf(hr, id);
    expect(by("s6").status).toBe("ready");
    // N/A needs a reason; a Loan Officer or Founder cannot touch the steps
    expect((await act(hr, "s8", "skip")).status).toBe(422);
    for (const c of [emp, founder]) expect((await act(c, "s8", "skip", "x")).status).toBeGreaterThanOrEqual(403);
    expect((await act(hr, "s8", "skip", "processor already assigned")).status).toBe(200);
    for (const k of ["s1a", "s4", "s6", "s7"]) expect((await act(ops, k, "complete")).status, k).toBe(200);
    s = await stagesOf(hr, id);
    // Cleared: steps 1A–8 are Done or N/A; first-loans support opens; onboarding itself is not finished
    expect(s.filter((x: any) => x.in_cleared).every((x) => ["completed", "skipped"].includes(x.status))).toBe(true);
    expect(by("s9").status).toBe("ready");
    expect((await hr.get(`/api/onboarding/${id}`)).data.instances[0].status).toBe("in_progress");
    expect(await (await hr.raw(`/onboarding/${id}`)).text()).toContain("Cleared");
    expect((await act(hr, "s9", "complete")).status).toBe(200);
    expect((await act(hr, "s10", "complete")).status).toBe(200);
    expect((await hr.get(`/api/onboarding/${id}`)).data.instances[0].status).toBe("completed");
    expect((await row<{ n: number }>("select count(*)::int as n from tasks where related_employee_id = $1 and status not in ('done','cancelled')", [id])).n).toBe(0);
  });
  it("keeps earlier workflows and their history intact, and no longer starts the placeholder for new Loan Officers", async () => {
    const live = (await admin.query("select t.name from workflow_templates t where t.kind = 'onboarding' and t.is_active and 'loan_officer' = any(t.applies_to_types)")).rows.map((r) => r.name);
    expect(live).toEqual(["MLO Onboarding — SOP v0.1 (draft)"]);
    // the seeded in-progress onboarding still has every step it started with
    const parker = await row<{ id: string }>("select id from employees where last_name = 'Sample-NewMLO'");
    const before = (await admin.query("select count(*)::int as n from onboarding_stages where employee_id = $1", [parker.id])).rows[0].n;
    expect(before).toBeGreaterThan(0);
    expect((await hr.get(`/api/onboarding/${parker.id}`)).data.stages).toHaveLength(before);
    expect((await row<{ n: number }>("select count(*)::int as n from workflow_template_stages where owner_label is not null")).n).toBe(12);
  });
  it("offboarding generates tasks and revokes portal access when it completes", async () => {
    const e = newEmployee({ designation: "Assistant", employment_status: "active" });
    const id = (await hr.send("POST", "/api/employees", e)).data.id;
    await it_.send("POST", "/api/access/users", { employee_id: id, role: "loan_officer", status: "active" });
    const uid = (await row<{ id: string }>("select id from portal_users where employee_id = $1", [id])).id;
    await admin.query("insert into sessions (token_hash, user_id, csrf_token, expires_at) values ('leaver-hash', $1, 'c', now() + interval '1 hour')", [uid]);
    const cur = (await hr.get(`/api/employees/${id}`)).data;
    expect((await founder.send("POST", `/api/employees/${id}/offboard`, { version: cur.version })).status).toBe(403); // needs employees.archive
    expect((await hr.send("POST", `/api/employees/${id}/offboard`, { version: cur.version })).status).toBe(200);
    expect((await hr.send("POST", `/api/employees/${id}/offboard`, { version: cur.version + 1 })).status).toBe(409); // already started
    let s = (await stagesOf(hr, id)).filter((x) => ["revoke_access", "return_assets", "final_hr"].includes(x.stage_key));
    for (const k of ["revoke_access", "return_assets"]) {
      const st = s.find((x) => x.stage_key === k)!;
      expect((await it_.send("POST", `/api/onboarding/stages/${st.id}`, { action: "complete", version: st.version })).status).toBe(200);
    }
    s = await stagesOf(hr, id);
    const fin = s.find((x) => x.stage_key === "final_hr")!;
    expect((await hr.send("POST", `/api/onboarding/stages/${fin.id}`, { action: "complete", version: fin.version })).status).toBe(200);
    expect((await hr.get(`/api/employees/${id}`)).data.employment_status).toBe("inactive");
    expect(await row("select status, (select count(*)::int from sessions s where s.user_id = u.id and revoked_at is null) as live from portal_users u where id = $1", [uid])).toEqual({ status: "deactivated", live: 0 });
    expect((await hr.send("DELETE", `/api/employees/${id}`)).status).toBe(200); // archive, not delete
    expect((await row<{ n: number }>("select count(*)::int as n from employees where id = $1 and archived_at is not null", [id])).n).toBe(1);
  });
});

describe("AC12 — duplicate prevention", () => {
  it("rejects a second employee with the same work email (any letter case) or NMLS ID", async () => {
    const e = newEmployee({ nmls_id: "7654321" });
    expect((await hr.send("POST", "/api/employees", e)).status).toBe(200);
    const dupEmail = await hr.send("POST", "/api/employees", { ...newEmployee(), work_email: e.work_email.toUpperCase() });
    expect(dupEmail.status).toBe(409);
    expect(dupEmail.error!.message).toContain("work email");
    expect((await hr.send("POST", "/api/employees", newEmployee({ nmls_id: "7654321" }))).status).toBe(409);
    expect((await row<{ n: number }>("select count(*)::int as n from employees where lower(work_email) = lower($1)", [e.work_email])).n).toBe(1);
  });
  it("creates exactly one employee when the same request is submitted twice at once", async () => {
    const e = newEmployee();
    const res = await Promise.all([hr.send("POST", "/api/employees", e), hr.send("POST", "/api/employees", e)]);
    expect(res.map((r) => r.status).sort()).toEqual([200, 409]);
    const ok = res.find((r) => r.status === 200)!;
    expect((await row<{ n: number }>("select count(*)::int as n from onboarding_instances where employee_id = $1", [ok.data.id])).n).toBe(1);
  });
  it("rejects duplicate licences, portal accounts and a second conversion of the same lead", async () => {
    const mloEmp = await empId("mlo");
    expect((await comp.send("POST", "/api/r/mlo_licences", { employee_id: mloEmp, state: "tx", licence_type: "MLO", status: "pending", sponsorship_status: "requested" })).status).toBe(409);
    expect((await it_.send("POST", "/api/access/users", { employee_id: mloEmp, role: "loan_officer" })).status).toBe(409);
    const lead = await row<{ id: string; version: number }>("select id, version from leads where contact_label = 'Synthetic Lead 003'");
    const first = await mlo.send("POST", `/api/mortgage/leads/${lead.id}/convert`, { version: lead.version, channel: "wholesale" });
    expect(first.status).toBe(200);
    expect(first.data.loan_code).toMatch(/^K2N-LN-\d{6}$/);
    expect((await mlo.send("POST", `/api/mortgage/leads/${lead.id}/convert`, { version: lead.version + 1, channel: "wholesale" })).status).toBe(409);
    expect((await row<{ n: number }>("select count(*)::int as n from loans where lead_id = $1", [lead.id])).n).toBe(1);
  });
});

describe("AC17 / AC18 — validation, honest failures and concurrent edits", () => {
  it("returns field-level errors and saves nothing for invalid input", async () => {
    const before = (await row<{ n: number }>("select count(*)::int as n from employees")).n;
    const res = await hr.send("POST", "/api/employees", { first_name: "", last_name: "X", work_email: "not-an-email", designation: "D", department: "Sales", record_group: "Not A Type", nmls_id: "abc" });
    expect(res.status).toBe(422);
    expect(Object.keys(res.error!.fields!)).toEqual(expect.arrayContaining(["first_name", "work_email", "record_group", "nmls_id"]));
    expect((await row<{ n: number }>("select count(*)::int as n from employees")).n).toBe(before);
    expect((await hr.send("POST", "/api/employees", newEmployee({ manager_id: "00000000-0000-4000-8000-000000000000" }))).status).toBe(422);
  });
  it("rolls back the whole operation when a later step fails (no half-created employee)", async () => {
    await admin.query("alter table training_records add constraint tmp_fail check (name <> 'BSA/AML Training') not valid");
    try {
      const e = newEmployee();
      const res = await hr.send("POST", "/api/employees", e);
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(res.data).toBeUndefined();
      expect((await row<{ n: number }>("select count(*)::int as n from employees where work_email = $1", [e.work_email])).n).toBe(0);
    } finally {
      await admin.query("alter table training_records drop constraint tmp_fail");
    }
  });
  it("rejects a stale update instead of silently overwriting someone else's change", async () => {
    const id = (await hr.send("POST", "/api/employees", newEmployee())).data.id;
    const v = (await hr.get(`/api/employees/${id}`)).data.version;
    expect((await hr.send("PATCH", `/api/employees/${id}`, { version: v, designation: "First writer" })).status).toBe(200);
    const stale = await ops.send("PATCH", `/api/employees/${id}`, { version: v, designation: "Second writer" });
    expect(stale.status).toBe(409);
    expect(stale.error!.code).toBe("stale");
    expect((await hr.get(`/api/employees/${id}`)).data.designation).toBe("First writer");
  });
  it("lets exactly one of two simultaneous updates win", async () => {
    const id = (await hr.send("POST", "/api/employees", newEmployee())).data.id;
    const v = (await hr.get(`/api/employees/${id}`)).data.version;
    const res = await Promise.all([hr.send("PATCH", `/api/employees/${id}`, { version: v, designation: "A" }), ops.send("PATCH", `/api/employees/${id}`, { version: v, designation: "B" })]);
    expect(res.map((r) => r.status).sort()).toEqual([200, 409]);
    const lic = (await comp.get("/api/r/company_licences")).data[0];
    const two = await Promise.all([comp.send("PATCH", `/api/r/company_licences/${lic.id}`, { version: lic.version, notes: "one" }), comp.send("PATCH", `/api/r/company_licences/${lic.id}`, { version: lic.version, notes: "two" })]);
    expect(two.map((r) => r.status).sort()).toEqual([200, 409]);
  });
  it("prevents circular reporting lines", async () => {
    const [f, o] = [await empId("founder"), await empId("opsadmin")];
    const cur = (await superAdmin.get(`/api/employees/${f}`)).data;
    expect((await superAdmin.send("PATCH", `/api/employees/${f}`, { version: cur.version, manager_id: o })).status).toBe(422);
    expect((await superAdmin.send("PATCH", `/api/employees/${f}`, { version: cur.version, manager_id: f })).status).toBe(422);
  });
  it("keeps finance amounts out of the audit trail and finance records away from other profiles", async () => {
    const fin = await login("superadmin");
    const rec = (await fin.get("/api/r/compensation_records")).data[0];
    expect((await fin.send("PATCH", `/api/r/compensation_records/${rec.id}`, { version: rec.version, amount_cents: 777700 })).status).toBe(200);
    const a = await row<{ changes: any }>("select changes from audit_log where entity_type = 'compensation_records' and entity_id = $1 order by id desc limit 1", [rec.id]);
    expect(a.changes).toEqual({ amount_cents: "changed" });
    for (const c of [founder, ops, mlo]) {
      expect((await c.get("/api/r/compensation_records")).status).toBe(403);
      expect((await c.send("PATCH", `/api/r/compensation_records/${rec.id}`, { version: rec.version + 1, amount_cents: 1 })).status).toBe(403);
    }
  });
});

describe("Employee Type — separate from Designation and Security Profile", () => {
  const typeRow = (key: string) => row<{ version: number; is_selectable: boolean; onboarding_not_required: boolean }>("select version, is_selectable, onboarding_not_required from employee_types where key = $1", [key]);

  it("offers exactly Partner / Founder, Admin and Loan Officer initially", async () => {
    const types = (await superAdmin.get("/api/access/employee-types")).data;
    expect(types.filter((t: any) => t.is_selectable).map((t: any) => t.name)).toEqual(["Partner / Founder", "Admin", "Loan Officer"]);
    const form = await (await superAdmin.raw("/employees?new=1")).text();
    for (const label of ["Employee Type", "Partner / Founder", "Loan Officer"]) expect(form).toContain(label);
    for (const gone of ["Record belongs to", "Job category", "job_category", "Reporting manager", "manager_id"]) expect(form, gone).not.toContain(gone);
    expect(/value\\?":\\?"staff/.test(form)).toBe(false); // the legacy type is not a selectable option
    expect(/value\\?":\\?"loan_officer/.test(form)).toBe(true);
    // an Admin is offered only the types inside their edit scope
    const adminForm = await (await hr.raw("/employees?new=1")).text();
    expect(adminForm).toContain("Loan Officer");
    expect(adminForm).not.toContain(">Partner / Founder<");
  });
  it("creates a Loan Officer with the existing MLO onboarding and training, without Job Category or Reporting Manager", async () => {
    const res = await hr.send("POST", "/api/employees", newEmployee());
    expect(res.status).toBe(200);
    expect(res.data).toMatchObject({ onboarding_started: true, onboarding_state: "started", training_records: 1 });
    expect(await row("select job_category, manager_id, record_group from employees where id = $1", [res.data.id])).toEqual({ job_category: "mlo", manager_id: null, record_group: "loan_officer" });
    expect((await stagesOf(hr, res.data.id)).map((s) => s.stage_key)).toEqual(["s1a", "s1b", "s2", "s3", "s4", "s5a", "s5b", "s6", "s7", "s8", "s9", "s10"]);
    expect((await admin.query("select name from training_records where employee_id = $1", [res.data.id])).rows).toEqual([{ name: "BSA/AML Training" }]);
  });
  it("assigns no unconfirmed onboarding or training to Founders or Admins, and says so explicitly", async () => {
    for (const type of ["founder", "admin"]) {
      const res = await superAdmin.send("POST", "/api/employees", newEmployee({ record_group: type, designation: "Test" }));
      expect(res.status, type).toBe(200);
      expect(res.data, type).toMatchObject({ onboarding_started: false, onboarding_state: "unconfigured", training_records: 0 });
      expect((await row<{ n: number }>("select (select count(*) from onboarding_instances where employee_id = $1)::int + (select count(*) from training_records where employee_id = $1)::int + (select count(*) from tasks where related_employee_id = $1)::int as n", [res.data.id])).n).toBe(0);
      const html = await (await superAdmin.raw(`/employees/${res.data.id}`)).text();
      expect(html, type).toContain("Onboarding is not configured for the employee type");
    }
    const cfg = (await superAdmin.get("/api/access/employee-types")).data;
    expect(Object.fromEntries(cfg.map((t: any) => [t.key, t.onboarding_state]))).toMatchObject({ founder: "unconfigured", admin: "unconfigured", loan_officer: "workflow" });
    for (const t of cfg.filter((x: any) => ["founder", "admin"].includes(x.key))) expect([t.workflows, t.training]).toEqual([[], []]);
    expect((await superAdmin.get("/api/metrics/onboarding")).data.find((m: any) => m.label.includes("no onboarding configured")).value).toBeGreaterThanOrEqual(2);
  });
  it("needs only the confirmed fields; hidden fields are optional and stored legacy values are kept", async () => {
    const u = unique();
    const res = await hr.send("POST", "/api/employees", { first_name: "Min", last_name: `Imal-${u}`, work_email: `min.${u}@key2nesthomeloans.com`, record_group: "loan_officer", designation: "Loan Officer" });
    expect(res.status).toBe(200);
    expect(res.data.employee_code).toMatch(/^K2N-E-\d{4}$/);
    expect(await row("select department, preferred_name, responsibilities, work_phone, joining_date, nmls_id, employment_status from employees where id = $1", [res.data.id]))
      .toEqual({ department: null, preferred_name: null, responsibilities: null, work_phone: null, joining_date: null, nmls_id: null, employment_status: "pending_start" });
    const id = await empId("mlo");
    const before = await row<{ department: string; responsibilities: string; version: number }>("select department, responsibilities, version from employees where id = $1", [id]);
    expect(before.department).toBe("Sales");
    await hr.send("PATCH", `/api/employees/${id}`, { version: before.version, designation: "Mortgage Loan Originator" });
    expect(await row("select department, responsibilities from employees where id = $1", [id])).toEqual({ department: before.department, responsibilities: before.responsibilities });
    const form = await (await hr.raw("/employees?new=1")).text();
    for (const label of ["First name", "Last name", "Company email", "Phone number", "Employee Type", "Designation", "Joining date", "Employment status"]) expect(form, label).toContain(label);
    for (const gone of ["Department", "Preferred name", "Assigned responsibilities", "\\\"department\\\"", "Reporting manager", "Job category"]) expect(form, gone).not.toContain(gone);
    const profile = await (await hr.raw(`/employees/${id}`)).text();
    for (const gone of ["Department", "Responsibilities", "Preferred name", "Confidential personnel record<", "Personal email", "Assigned systems"]) expect(profile, gone).not.toContain(gone);
  });
  it("requires a selectable, known type and keeps the access limits", async () => {
    const { record_group: _t, ...noType } = newEmployee();
    void _t;
    const none = await hr.send("POST", "/api/employees", noType);
    expect(none.status).toBe(422);
    expect(none.error!.fields).toHaveProperty("record_group");
    expect((await superAdmin.send("POST", "/api/employees", newEmployee({ record_group: "staff" }))).status).toBe(422); // legacy type: not selectable
    expect((await superAdmin.send("POST", "/api/employees", newEmployee({ record_group: "no_such_type" }))).status).toBe(422);
    for (const t of ["founder", "admin"]) expect((await hr.send("POST", "/api/employees", newEmployee({ record_group: t }))).status, t).toBe(403);
  });
  it("lets an authorised administrator add a future type with no code change; it starts unconfigured and outside every profile's scope", async () => {
    const name = `Processor ${unique()}`;
    for (const c of [hr, founder, mlo]) expect((await c.send("POST", "/api/access/employee-types", { name })).status).toBe(403);
    const made = await superAdmin.send("POST", "/api/access/employee-types", { name });
    expect(made.status).toBe(200);
    const key = made.data.key;
    expect((await superAdmin.send("POST", "/api/access/employee-types", { name })).status).toBe(409);
    const t = (await superAdmin.get("/api/access/employee-types")).data.find((x: any) => x.key === key);
    expect(t).toMatchObject({ is_selectable: true, onboarding_state: "unconfigured", onboarding_not_required: false, workflows: [], training: [] });
    expect((await admin.query("select count(*)::int as n from roles where $1 = any(employee_view_groups) or $1 = any(employee_edit_groups)", [key])).rows[0].n).toBe(0);
    expect((await admin.query("select count(*)::int as n from role_permissions")).rows[0].n).toBe(permissionRows); // no permissions were created
    // not silently skipped: the employee is created, flagged, and visible only to a Super Admin until scopes are set
    const e = await superAdmin.send("POST", "/api/employees", newEmployee({ record_group: key, designation: "Loan Processor" }));
    expect(e.data).toMatchObject({ onboarding_started: false, onboarding_state: "unconfigured", training_records: 0 });
    expect((await hr.send("POST", "/api/employees", newEmployee({ record_group: key }))).status).toBe(403);
    expect((await hr.get(`/api/employees/${e.data.id}`)).status).toBe(404);
    expect((await mlo.get(`/api/employees/${e.data.id}`)).status).toBe(404);
    // configuring applicability by type takes effect for the next employee
    const tpl = await superAdmin.send("POST", "/api/admin/workflows", { name: `Onboarding ${name}`, kind: "onboarding", applies_to_types: [key], is_active: true });
    expect(tpl.status).toBe(200);
    expect((await superAdmin.send("POST", "/api/admin/workflows", { name: "Bad types", kind: "onboarding", applies_to_types: ["nope"] })).status).toBe(422);
    await superAdmin.send("POST", `/api/admin/workflows/${tpl.data.id}/stages`, { stage_key: "welcome", name: "Welcome", owner_role: "admin" });
    expect((await superAdmin.send("POST", "/api/r/training_requirements", { name: `Training ${name}`, applies_to_types: [key] })).status).toBe(200);
    const e2 = await superAdmin.send("POST", "/api/employees", newEmployee({ record_group: key, designation: "Loan Processor" }));
    expect(e2.data).toMatchObject({ onboarding_started: true, onboarding_state: "started", training_records: 1 });
    // an explicit "not required" decision is honoured once no workflow applies
    const w = await row<{ version: number }>("select version from workflow_templates where id = $1", [tpl.data.id]);
    await superAdmin.send("PATCH", `/api/admin/workflows/${tpl.data.id}`, { version: w.version, name: `Onboarding ${name}`, kind: "onboarding", applies_to_types: [], is_active: false });
    expect((await superAdmin.send("PATCH", `/api/access/employee-types/${key}`, { version: (await typeRow(key)).version, onboarding_not_required: true })).status).toBe(200);
    const e3 = await superAdmin.send("POST", "/api/employees", newEmployee({ record_group: key }));
    expect(e3.data.onboarding_state).toBe("not_required");
    // retire the type from selection; existing records keep it
    expect((await superAdmin.send("PATCH", `/api/access/employee-types/${key}`, { version: (await typeRow(key)).version, is_selectable: false })).status).toBe(200);
    expect((await superAdmin.send("POST", "/api/employees", newEmployee({ record_group: key }))).status).toBe(422);
    expect((await row<{ n: number }>("select count(*)::int as n from employees where record_group = $1", [key])).n).toBe(3);
    const audited = (await admin.query("select distinct action from audit_log where entity_type = 'employee_type' and entity_id = $1 order by 1", [key])).rows.map((r) => r.action);
    expect(audited).toEqual(["employee_type.created", "employee_type.updated"]);
  });
  it("changing an Employee Type never grants or elevates portal permissions", async () => {
    const lo = await makeLoanOfficer(hr);
    const before = { perms: (await superAdmin.get(`/api/access/users/${lo.userId}`)).data.permissions, user: await row("select role, status from portal_users where id = $1", [lo.userId]) };
    const e = (await superAdmin.get(`/api/employees/${lo.employeeId}`)).data;
    expect((await hr.send("PATCH", `/api/employees/${lo.employeeId}`, { version: e.version, record_group: "admin" })).status).toBe(403); // outside the Admin's authority
    expect((await superAdmin.send("PATCH", `/api/employees/${lo.employeeId}`, { version: e.version, record_group: "founder" })).status).toBe(200);
    expect((await superAdmin.get(`/api/access/users/${lo.userId}`)).data.permissions).toEqual(before.perms);
    expect(await row("select role, status from portal_users where id = $1", [lo.userId])).toEqual(before.user);
    // still a Loan Officer in the portal: own record only, no management or admin access
    expect((await lo.client.get("/api/employees")).data.map((x: any) => x.id)).toEqual([lo.employeeId]);
    for (const p of ["/api/finance/summary", "/api/access/users", "/api/r/company_licences", "/api/metrics/people"]) expect((await lo.client.get(p)).status, p).toBe(403);
    expect((await row<{ n: number }>("select count(*)::int as n from user_permission_overrides where user_id = $1", [lo.userId])).n).toBe(0);
    // and the designation is untouched by either attribute
    expect((await superAdmin.get(`/api/employees/${lo.employeeId}`)).data).toMatchObject({ designation: lo.input.designation, record_group: "founder", employee_type: "Partner / Founder" });
  });
  it("updates a record without the hidden fields and leaves legacy values untouched", async () => {
    const id = await empId("mlo");
    const before = await row<{ job_category: string; manager_id: string; version: number }>("select job_category, manager_id, version from employees where id = $1", [id]);
    expect(before.job_category).toBe("mlo");
    expect(before.manager_id).toBeTruthy();
    expect((await hr.send("PATCH", `/api/employees/${id}`, { version: before.version, work_phone: "555-0142" })).status).toBe(200);
    expect(await row("select job_category, manager_id from employees where id = $1", [id])).toEqual({ job_category: before.job_category, manager_id: before.manager_id });
    // legacy "Other staff" records are preserved and still open and editable
    const legacy = await row<{ id: string; n: number }>("select min(id::text) as id, count(*)::int as n from employees where record_group = 'staff'");
    expect(legacy.n).toBeGreaterThan(0);
    const rec = (await hr.get(`/api/employees/${legacy.id}`)).data;
    expect(rec.employee_type).toBe("Other staff (legacy)");
    expect((await hr.send("PATCH", `/api/employees/${legacy.id}`, { version: rec.version, work_phone: "555-0143" })).status).toBe(200);
  });
  it("shows neither hidden field on forms, profiles, the directory or the CSV export", async () => {
    const id = await empId("mlo");
    for (const [c, path] of [[hr, `/employees/${id}`], [superAdmin, `/employees/${id}`], [founder, `/employees/${id}`], [mlo, "/profile"], [hr, "/employees"]] as const) {
      const html = await (await c.raw(path)).text();
      for (const hidden of ["Job category", "job_category", "Reporting manager", "Reports to", "manager_id"]) expect(html, `${path}: ${hidden}`).not.toContain(hidden);
    }
    const profile = await (await superAdmin.raw(`/employees/${id}`)).text();
    for (const label of ["Employee Type", "Designation", "Security profile"]) expect(profile, label).toContain(label);
    const header = (await (await hr.raw("/api/export/employees")).text()).split("\r\n")[0];
    expect(header).toBe("employee_code,first_name,last_name,work_email,work_phone,designation,department,employee_type,joining_date,employment_status,nmls_id");
  });
});
