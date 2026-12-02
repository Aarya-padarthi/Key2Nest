import { describe, expect, it, beforeAll } from "vitest";
import { admin, asUser, empId, login, newEmployee, row, type Client } from "./helpers";
import { startServer } from "./global-setup";

let hr: Client, ops: Client, it_: Client, comp: Client, emp: Client, superAdmin: Client, founder: Client, mlo: Client;
beforeAll(async () => {
  [hr, ops, it_, comp, emp, superAdmin, founder, mlo] = await Promise.all(["hradmin", "opsadmin", "opsadmin", "opsadmin", "mlo2", "superadmin", "founder", "mlo"].map(login));
});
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
    expect(stages.map((s) => s.stage_key)).toEqual(["documents", "accounts", "licensing", "training", "orientation", "signoff"]);
    expect(stages.filter((s) => s.status === "ready").map((s) => s.stage_key)).toEqual(["documents", "accounts"]); // parallel stages
    expect(stages.filter((s) => s.status === "blocked")).toHaveLength(4);
    const tasks = (await admin.query("select assignee_role, status from tasks where related_employee_id = $1 order by assignee_role", [id])).rows;
    expect(tasks).toEqual([{ assignee_role: "admin", status: "open" }, { assignee_role: "admin", status: "open" }]);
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
    const doc = sa.find((s) => s.stage_key === "documents")!;
    expect((await hr.send("POST", `/api/onboarding/stages/${doc.id}`, { action: "complete", version: doc.version, note: "filed" })).status).toBe(200);
    // rename so the directory order of A and B flips, then re-read by stable id
    const cur = (await hr.get(`/api/employees/${a}`)).data;
    await hr.send("PATCH", `/api/employees/${a}`, { version: cur.version, last_name: "Aardvark-A" });
    const [sa2, sb2] = [await stagesOf(hr, a), await stagesOf(hr, b)];
    expect(sa2.find((s) => s.stage_key === "documents")!.status).toBe("completed");
    expect(sa2.find((s) => s.stage_key === "licensing")!.status).toBe("ready"); // dependency unblocked
    expect(sb2.map((s) => s.status)).toEqual(sb.map((s) => s.status)); // B untouched
    const task = await row<{ status: string }>("select status from tasks where source_id = $1", [doc.id]);
    expect(task.status).toBe("done");
  });
  it("runs a workflow to completion through tasks, exceptions and dependencies", async () => {
    const id = (await hr.send("POST", "/api/employees", newEmployee({ job_category: "processor", designation: "Loan Processor" }))).data.id;
    let s = await stagesOf(hr, id);
    const by = (k: string) => s.find((x) => x.stage_key === k)!;
    // a blocked stage cannot be completed early
    expect((await hr.send("POST", `/api/onboarding/stages/${by("orientation").id}`, { action: "complete", version: by("orientation").version })).status).toBe(409);
    // an exception needs an explanation and blocks the linked task
    expect((await hr.send("POST", `/api/onboarding/stages/${by("documents").id}`, { action: "exception", version: by("documents").version })).status).toBe(422);
    expect((await hr.send("POST", `/api/onboarding/stages/${by("documents").id}`, { action: "exception", version: by("documents").version, note: "awaiting signature" })).status).toBe(200);
    expect((await row<{ status: string }>("select status from tasks where source_id = $1", [by("documents").id])).status).toBe("blocked");
    s = await stagesOf(hr, id);
    await hr.send("POST", `/api/onboarding/stages/${by("documents").id}`, { action: "resolve", version: by("documents").version });
    s = await stagesOf(hr, id);
    await hr.send("POST", `/api/onboarding/stages/${by("documents").id}`, { action: "complete", version: by("documents").version });
    // the owning team (IT) completes its stage from the task list — no second tracker
    const itTask = (await it_.get("/api/tasks")).data.find((t: any) => t.related_employee_id === id && t.title.includes("Create company accounts"));
    expect((await emp.send("PATCH", `/api/tasks/${itTask.id}`, { version: itTask.version, status: "done" })).status).toBe(404); // not their task
    expect((await it_.send("PATCH", `/api/tasks/${itTask.id}`, { version: itTask.version, status: "done", completion_evidence: "accounts created" })).status).toBe(200);
    s = await stagesOf(hr, id);
    expect(by("accounts").status).toBe("completed");
    expect(by("orientation").status).toBe("ready");
    await hr.send("POST", `/api/onboarding/stages/${by("orientation").id}`, { action: "complete", version: by("orientation").version });
    s = await stagesOf(ops, id);
    expect(by("signoff").status).toBe("ready");
    expect((await ops.send("POST", `/api/onboarding/stages/${by("signoff").id}`, { action: "complete", version: by("signoff").version })).status).toBe(200);
    expect((await hr.get(`/api/onboarding/${id}`)).data.instances[0].status).toBe("completed");
    expect((await row<{ n: number }>("select count(*)::int as n from tasks where related_employee_id = $1 and status <> 'done'", [id])).n).toBe(0);
  });
  it("offboarding generates tasks and revokes portal access when it completes", async () => {
    const e = newEmployee({ job_category: "other", designation: "Assistant", employment_status: "active" });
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
    const res = await hr.send("POST", "/api/employees", { first_name: "", last_name: "X", work_email: "not-an-email", designation: "D", department: "Sales", job_category: "astronaut", nmls_id: "abc" });
    expect(res.status).toBe(422);
    expect(Object.keys(res.error!.fields!)).toEqual(expect.arrayContaining(["first_name", "work_email", "job_category", "nmls_id"]));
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

describe("Simplified employee entry — Job Category and Reporting Manager are not entered", () => {
  const minimal = (over: Record<string, unknown> = {}) => {
    const { job_category: _c, ...rest } = newEmployee();
    void _c;
    return { ...rest, ...over };
  };
  it("creates a Loan Officer without either field; onboarding and training still start", async () => {
    const res = await hr.send("POST", "/api/employees", minimal({ record_group: "loan_officer" }));
    expect(res.status).toBe(200);
    expect(res.data).toMatchObject({ onboarding_started: true, training_records: 1 });
    expect(await row("select job_category, manager_id, record_group from employees where id = $1", [res.data.id])).toEqual({ job_category: "mlo", manager_id: null, record_group: "loan_officer" });
    expect((await stagesOf(hr, res.data.id)).map((s) => s.stage_key)).toEqual(["documents", "accounts", "licensing", "training", "orientation", "signoff"]);
  });
  it("creates other staff without inventing a job category, and says plainly that no workflow started", async () => {
    const res = await hr.send("POST", "/api/employees", minimal({ record_group: "staff", designation: "Assistant" }));
    expect(res.status).toBe(200);
    expect(res.data).toMatchObject({ onboarding_started: false, training_records: 0 });
    expect(await row("select job_category, manager_id from employees where id = $1", [res.data.id])).toEqual({ job_category: null, manager_id: null });
    expect((await row<{ n: number }>("select count(*)::int as n from onboarding_instances where employee_id = $1", [res.data.id])).n).toBe(0);
    expect((await hr.get(`/api/employees/${res.data.id}`)).status).toBe(200);
  });
  it("still requires the record to be classified, and keeps the access limits", async () => {
    const none = await hr.send("POST", "/api/employees", minimal());
    expect(none.status).toBe(422);
    expect(none.error!.fields).toHaveProperty("record_group");
    expect((await hr.send("POST", "/api/employees", minimal({ record_group: "founder" }))).status).toBe(403);
    expect((await hr.send("POST", "/api/employees", minimal({ record_group: "admin" }))).status).toBe(403);
  });
  it("updates a record without the hidden fields and leaves their stored values untouched", async () => {
    const id = await empId("mlo");
    const before = await row<{ job_category: string; manager_id: string; version: number }>("select job_category, manager_id, version from employees where id = $1", [id]);
    expect(before.job_category).toBe("mlo");
    expect(before.manager_id).toBeTruthy(); // a Founder-group manager the Admin cannot even see
    const res = await hr.send("PATCH", `/api/employees/${id}`, { version: before.version, work_phone: "555-0142", designation: "Mortgage Loan Originator" });
    expect(res.status).toBe(200);
    expect(await row("select job_category, manager_id from employees where id = $1", [id])).toEqual({ job_category: before.job_category, manager_id: before.manager_id });
  });
  it("does not show either field on the creation form, the edit form or profile views", async () => {
    const id = await empId("mlo");
    for (const [c, path] of [[hr, "/employees?new=1"], [hr, `/employees/${id}`], [superAdmin, `/employees/${id}`], [founder, `/employees/${id}`], [mlo, "/profile"], [hr, "/employees"]] as const) {
      const html = await (await c.raw(path)).text();
      for (const hidden of ["Job category", "job_category", "Reporting manager", "Reports to", "manager_id"]) expect(html, `${path}: ${hidden}`).not.toContain(hidden);
      expect(html, path).toContain(path === "/employees?new=1" || path === "/employees" ? "Designation" : "Designation");
    }
    const profile = await (await superAdmin.raw(`/employees/${id}`)).text();
    expect(profile).toContain("Security profile"); // remains a separate attribute from the designation
  });
});
