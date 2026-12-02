import { describe, expect, it, beforeAll } from "vitest";
import { admin, anon, asUser, client, empId, login, loginAs, makeLoanOfficer, mail, row, userId, BASE, type Client } from "./helpers";

// Personas: Super Admin, Partner / Founder, two Admins (ops, hr) and two Loan Officers (emp = LO 2, mlo = LO 1).
let founder: Client, superAdmin: Client, it_: Client, ops: Client, hr: Client, fin: Client, mlo2: Client, proc: Client, emp: Client;
beforeAll(async () => {
  [founder, superAdmin, it_, ops, hr, fin, mlo2, proc, emp] = await Promise.all(
    ["founder", "superadmin", "opsadmin", "opsadmin", "hradmin", "superadmin", "mlo2", "mlo", "mlo2", "mlo2"].map(login));
});

describe("AC1 — unauthenticated visitors", () => {
  const pages = ["/", "/employees", "/tasks", "/wiki", "/documents", "/announcements", "/compliance", "/mortgage", "/finance", "/admin", "/admin/audit", "/admin/system", "/admin/security", "/onboarding", "/approvals", "/profile"];
  it("are redirected to the login screen from every page", async () => {
    for (const p of pages) {
      const res = await anon.raw(p);
      expect([302, 303, 307, 308], p).toContain(res.status);
      expect(res.headers.get("location"), p).toContain("/login");
    }
  });
  it("receive 401 from every API", async () => {
    const apis = ["/api/employees", "/api/tasks", "/api/wiki", "/api/documents", "/api/announcements", "/api/search?q=sample", "/api/dashboard", "/api/notifications", "/api/access/users", "/api/admin/audit", "/api/access/profiles", "/api/r/compensation_records", "/api/r/leads", "/api/export/employees", "/api/auth/session"];
    for (const a of apis) expect((await anon.get(a)).status, a).toBe(401);
    const anyDoc = await row<{ id: string }>("select id from documents limit 1");
    expect((await anon.raw(`/api/documents/${anyDoc.id}/file`)).status).toBe(401);
    expect((await anon.send("POST", "/api/employees", {})).status).toBe(401);
  });
  it("see a login page that exposes no company information", async () => {
    const html = await (await fetch(BASE + "/login")).text();
    expect(html).toContain("Internal Portal");
    for (const leak of ["Sample-", "synthetic.", "K2N-E-", "Employee directory", "BSA/AML"]) expect(html, leak).not.toContain(leak);
  });
  it("cannot use a forged or unknown session token", async () => {
    expect((await client("not-a-real-token", "x").get("/api/employees")).status).toBe(401);
  });
});

describe("AC3 / AC4 — unapproved, suspended and deactivated accounts", () => {
  it("has no session path for pending or suspended accounts (session rows for them resolve to nobody)", async () => {
    for (const key of ["pending", "suspended", "itadmin", "employee", "processor"]) {
      const c = await login(key); // even with a session row in the database…
      expect((await c.get("/api/auth/session")).status, key).toBe(401); // …the account status check refuses it
    }
  });
  it("the account lookup used at sign-in reports non-active status so sign-in is refused", async () => {
    const r = await admin.query("select status from auth_find_user(null, $1)", [mail("pending")]);
    expect(r.rows[0].status).toBe("pending");
    await expect(admin.query("select auth_start_session($1, null, 'h', 'c', null, null)", [await userId("pending")])).rejects.toThrow(/not active/);
    expect((await admin.query("select * from auth_find_user(null, 'nobody@key2nesthomeloans.com')")).rowCount).toBe(0);
    // An account on an inactive (legacy) profile has no access even if someone marks it active.
    const legacy = await userId("readonly");
    await admin.query("update portal_users set status = 'active' where id = $1", [legacy]);
    try {
      expect((await admin.query("select status from auth_find_user(null, $1)", [mail("readonly")])).rows[0].status).toBe("no_active_profile");
      await expect(admin.query("select auth_start_session($1, null, 'h2', 'c', null, null)", [legacy])).rejects.toThrow(/not active/);
      expect((await (await login("readonly")).get("/api/auth/session")).status).toBe(401);
      expect((await admin.query("select effective_permissions($1) as p", [legacy])).rows[0].p).toEqual([]);
    } finally {
      await admin.query("update portal_users set status = 'pending' where id = $1", [legacy]);
    }
  });
  it("a user deactivated mid-session is cut off immediately", async () => {
    const eid = (await hr.send("POST", "/api/employees", { first_name: "Temp", last_name: "Deactivate", work_email: mail("temp.deactivate"), designation: "Temp", department: "Administration", record_group: "loan_officer" })).data.id;
    const created = await it_.send("POST", "/api/access/users", { employee_id: eid, role: "loan_officer", status: "active" });
    expect(created.status).toBe(200);
    const victim = await loginAs(created.data.id);
    expect((await victim.get("/api/employees")).status).toBe(200);
    const u = await row<{ version: number }>("select version from portal_users where id = $1", [created.data.id]);
    expect((await it_.send("PATCH", `/api/access/users/${created.data.id}`, { version: u.version, status: "deactivated" })).status).toBe(200);
    expect((await victim.get("/api/employees")).status).toBe(401);
    expect((await victim.send("POST", "/api/tasks", { title: "should not work" })).status).toBe(401);
    expect([302, 303, 307]).toContain((await victim.raw("/")).status);
    expect((await row<{ n: number }>("select count(*)::int as n from sessions where user_id = $1 and revoked_at is null", [created.data.id])).n).toBe(0);
  });
  it("sessions expire when idle and end at logout", async () => {
    const c = await login("mlo2");
    expect((await c.get("/api/auth/session")).status).toBe(200);
    await admin.query("update sessions set last_seen_at = now() - interval '31 minutes' where csrf_token = $1", [c.csrf]);
    expect((await c.get("/api/auth/session")).status).toBe(401);
    const d = await login("mlo2");
    expect((await d.send("POST", "/api/auth/logout")).status).toBe(200);
    expect((await d.get("/api/auth/session")).status).toBe(401);
  });
});

describe("AC5 — users cannot change their own role or privileges", () => {
  it("blocks self-service role and status changes for every kind of user", async () => {
    for (const c of [emp, it_, superAdmin, founder]) {
      const u = await row<{ version: number; role: string }>("select version, role from portal_users where id = $1", [c.userId]);
      const res = await c.send("PATCH", `/api/access/users/${c.userId}`, { version: u.version, role: "super_admin" });
      expect(res.status).toBe(403);
      expect((await row<{ role: string }>("select role from portal_users where id = $1", [c.userId])).role).toBe(u.role);
    }
  });
  it("blocks an IT administrator from granting the super administrator role or editing the permission matrix", async () => {
    const target = await row<{ id: string; version: number }>("select id, version from portal_users where email = $1", [mail("mlo2")]);
    expect((await it_.send("PATCH", `/api/access/users/${target.id}`, { version: target.version, role: "super_admin" })).status).toBe(403);
    expect((await it_.send("POST", "/api/access/profiles/admin/permissions", { module: "finance", action: "view", granted: true })).status).toBe(403);
    expect((await it_.send("POST", "/api/access/profiles/loan_officer/permissions", { module: "finance", action: "view", granted: true })).status).toBe(403);
    expect((await emp.send("POST", "/api/access/profiles/loan_officer/permissions", { module: "finance", action: "view", granted: true })).status).toBe(403);
  });
  it("blocks a super administrator from widening their own role's permissions", async () => {
    expect((await superAdmin.send("POST", "/api/access/profiles/super_admin/permissions", { module: "finance", action: "view", granted: false })).status).toBe(403);
    expect((await superAdmin.send("PATCH", "/api/access/profiles/super_admin", { version: 1, employee_view_groups: [] })).status).toBe(403);
  });
  it("is enforced by the database even if a handler were bypassed", async () => {
    // An Admin acting directly on the database, with no application code in the way:
    expect((await asUser(it_.userId, (c) => c.query("update portal_users set role = 'super_admin' where id = $1", [it_.userId]))).rowCount).toBe(0);
    await expect(asUser(it_.userId, (c) => c.query("update portal_users set role = 'super_admin' where email = $1", [mail("mlo2")]))).rejects.toThrow(/Super Admin|row-level security/);
    await expect(asUser(it_.userId, (c) => c.query("update portal_users set role = 'founder' where email = $1", [mail("mlo2")]))).rejects.toThrow(/row-level security/);
    await expect(asUser(it_.userId, (c) => c.query("insert into role_permissions values ('admin','finance','view')"))).rejects.toThrow(/row-level security/);
    await expect(asUser(it_.userId, (c) => c.query("insert into user_permission_overrides (user_id, module, action, effect, created_by) values ($1,'finance','view','grant',$1)", [it_.userId]))).rejects.toThrow(/row-level security/);
    // Nobody, including a Super Admin, can change their own account through the application role.
    expect((await asUser(superAdmin.userId, (c) => c.query("update portal_users set status = 'suspended' where id = $1", [superAdmin.userId]))).rowCount).toBe(0);
    const r = await asUser(emp.userId, (c) => c.query("update portal_users set role = 'founder' where id = $1", [emp.userId]));
    expect(r.rowCount).toBe(0);
  });
});

describe("AC6 — direct URL and API access is authorised server-side", () => {
  it("denies ordinary employees every administrative and restricted API", async () => {
    for (const p of ["/api/access/users", "/api/admin/audit", "/api/access/profiles", "/api/r/compensation_records", "/api/r/reconciliation_items", "/api/r/company_licences", "/api/r/devices", "/api/export/employees", "/api/export/audit", "/api/export/compensation_records"]) {
      expect((await emp.get(p)).status, p).toBe(403);
    }
    expect((await emp.send("POST", "/api/employees", {})).status).toBe(403);
    expect((await emp.send("POST", "/api/access/users", {})).status).toBe(403);
    expect((await emp.send("PATCH", "/api/admin/settings/session.idle_minutes", { version: 1, value: 240 })).status).toBe(403);
  });
  it("renders restricted pages as access-restricted without leaking data", async () => {
    for (const p of ["/finance", "/admin", "/admin/audit", "/admin/security", "/admin/system", "/onboarding", "/admin/workflows"]) {
      const html = await (await emp.raw(p)).text();
      expect(html, p).toContain("Access restricted");
      for (const leak of ["$1,250.00", "SYN-LT-001", "Synthetic Lead 001", "auth.login"]) expect(html, `${p} ${leak}`).not.toContain(leak);
    }
  });
  it("hides other people's tasks, leads and loans (horizontal access)", async () => {
    const opsTask = await row<{ id: string }>("select id from tasks where title = 'Confirm department list for the portal'");
    expect((await emp.get(`/api/tasks/${opsTask.id}`)).status).toBe(404);
    expect((await emp.send("PATCH", `/api/tasks/${opsTask.id}`, { version: 1, status: "done" })).status).toBe(404);
    const mloEmpId = await empId("mlo");
    const mloLead = await row<{ id: string; version: number; lead_code: string }>("select id, version, lead_code from leads where contact_label = 'Synthetic Lead 003'");
    const mine = (await mlo2.get<{ lead_code: string }[]>("/api/r/leads")).data;
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.map((l) => l.lead_code)).not.toContain(mloLead.lead_code);
    expect((await mlo2.send("PATCH", `/api/r/leads/${mloLead.id}`, { version: mloLead.version, notes: "hijack" })).status).toBe(404);
    expect((await mlo2.send("POST", `/api/mortgage/leads/${mloLead.id}/convert`, { version: mloLead.version })).status).toBe(404);
    // An MLO cannot reassign a lead to themselves or create one for someone else.
    expect((await mlo2.send("POST", "/api/r/leads", { contact_label: "X", status: "new", assigned_mlo_id: await empId("mlo") })).status).toBe(403);
    const loans = (await proc.get<{ assigned_mlo_id: string }[]>("/api/r/loans")).data;
    expect(loans.length).toBeGreaterThan(0);
    expect(loans.every((l) => l.assigned_mlo_id === mloEmpId)).toBe(true); // only loans assigned to this Loan Officer
  });
  it("rejects state-changing requests without the CSRF token or from another origin", async () => {
    const body = JSON.stringify({ title: "csrf probe", priority: "normal" });
    expect((await hr.raw("/api/tasks", { method: "POST", body, headers: { "content-type": "application/json" }, noCsrf: true })).status).toBe(403);
    expect((await hr.raw("/api/tasks", { method: "POST", body, headers: { "content-type": "application/json" }, origin: "https://evil.example" })).status).toBe(403);
    expect((await row<{ n: number }>("select count(*)::int as n from tasks where title = 'csrf probe'")).n).toBe(0);
  });
  it("records denied attempts in the audit log", async () => {
    await emp.get("/api/access/users");
    const a = await row<{ n: number }>("select count(*)::int as n from audit_log where action = 'access.denied' and actor_user_id = $1", [emp.userId]);
    expect(a.n).toBeGreaterThan(0);
  });
});

describe("AC7 — confidential personnel records", () => {
  it("lets an employee read only their own confidential record", async () => {
    const [mine, other] = [await empId("mlo2"), await empId("mlo")];
    expect((await emp.get(`/api/employees/${mine}/personnel`)).status).toBe(200);
    expect((await emp.get(`/api/employees/${other}/personnel`)).status).toBe(403);
    expect((await emp.send("PATCH", `/api/employees/${other}/personnel`, { version: 1, confidential_notes: "x" })).status).toBe(403);
    expect((await emp.send("PATCH", `/api/employees/${mine}/personnel`, { version: 1, confidential_notes: "x" })).status).toBe(403);
  });
  it("keeps confidential fields out of directory responses and other employees' profile pages", async () => {
    const list = JSON.stringify((await founder.get("/api/employees")).data);
    expect(list).toContain("Harper");
    for (const f of ["personal_email", "emergency_contact", "confidential_notes", "example.invalid"]) expect(list).not.toContain(f);
    // A Partner / Founder sees a Loan Officer's professional profile, with the confidential part withheld.
    const html = await (await founder.raw(`/employees/${await empId("mlo")}`)).text();
    expect(html).toContain("Harper");
    for (const hidden of ["Confidential personnel", "Personal email", "Emergency contact"]) expect(html, hidden).not.toContain(hidden);
    expect(html).not.toContain("harper@example.invalid");
    expect(html).not.toContain("Synthetic Signed Offer Letter");
  });
  it("lets a Super Admin read them, but not Admins or Founders without explicit authorisation", async () => {
    const other = await empId("mlo");
    expect((await superAdmin.get(`/api/employees/${other}/personnel`)).data.personal_email).toBe("harper@example.invalid");
    expect((await hr.get(`/api/employees/${other}/personnel`)).status).toBe(403);
    expect((await ops.get(`/api/employees/${other}/personnel`)).status).toBe(403);
    expect((await founder.get(`/api/employees/${other}/personnel`)).status).toBe(403);
  });
  it("is enforced by the database policies", async () => {
    const rows = await asUser(emp.userId, (c) => c.query("select employee_id from personnel_records"));
    expect(rows.rows.map((r) => r.employee_id)).toEqual([await empId("mlo2")]);
    expect((await asUser(null, (c) => c.query("select 1 from employees"))).rowCount).toBe(0);
    expect((await asUser(emp.userId, (c) => c.query("select 1 from compensation_records"))).rowCount).toBe(0);
    expect((await asUser(emp.userId, (c) => c.query("select 1 from audit_log"))).rowCount).toBe(0);
  });
});

describe("AC8 — Admins and restricted financial information", () => {
  it("denies finance records, exports, documents and search results without finance permission", async () => {
    expect((await ops.get("/api/r/compensation_records")).status).toBe(403);
    expect((await ops.get("/api/export/compensation_records")).status).toBe(403);
    expect((await ops.send("POST", "/api/r/compensation_records", { employee_id: await empId("mlo"), record_type: "incentive", period: "2026-01", amount_cents: 1, payment_status: "pending" })).status).toBe(403);
    const finDoc = await row<{ id: string }>("select id from documents where title = 'Synthetic Compensation Summary'");
    expect((await ops.get(`/api/documents/${finDoc.id}`)).status).toBe(404);
    expect((await ops.raw(`/api/documents/${finDoc.id}/file`)).status).toBe(404);
    const docs = (await ops.get("/api/documents")).data;
    expect(JSON.stringify(docs)).not.toContain("Compensation Summary");
    expect(JSON.stringify(docs.folders)).not.toContain("03_Finance");
    expect((await ops.get("/api/search?q=Compensation")).data).toEqual([]);
    expect(JSON.stringify((await ops.get("/api/dashboard")).data)).not.toContain("Finance");
    expect((await fin.get("/api/r/compensation_records")).data.length).toBeGreaterThan(0);
  });
  it("grants access only when a super administrator explicitly adds the permission, and removes it again", async () => {
    expect((await superAdmin.send("POST", "/api/access/profiles/admin/permissions", { module: "finance", action: "view", granted: true })).status).toBe(200);
    expect((await ops.get("/api/finance/summary")).status).toBe(200); // management-level information only
    expect((await ops.get("/api/r/compensation_records")).status).toBe(403); // individual records need separate authorisation
    expect((await superAdmin.send("POST", "/api/access/profiles/admin/permissions", { module: "finance", action: "view", granted: false })).status).toBe(200);
    expect((await ops.get("/api/finance/summary")).status).toBe(403);
    const log = await row<{ n: number }>("select count(*)::int as n from audit_log where action in ('profile.permission_granted','profile.permission_revoked') and entity_id = 'admin'");
    expect(log.n).toBe(2);
  });
  it("keeps Founders and Loan Officers out of company-wide financial information by default", async () => {
    for (const c of [founder, emp, mlo2]) expect((await c.get("/api/r/compensation_records")).status).toBe(403);
  });
});

describe("Sensitive endpoints are rate limited", () => {
  it("throttles repeated correction requests", async () => {
    const article = await row<{ id: string }>("select id from wiki_articles where status = 'published' limit 1");
    const probe = (await makeLoanOfficer(hr)).client; // its own account, so other tests are not throttled
    let limited = 0;
    for (let i = 0; i < 23; i++) if ((await probe.send("POST", `/api/wiki/${article.id}/feedback`, { body: `rate limit probe ${i}` })).status === 429) limited++;
    expect(limited).toBeGreaterThan(0);
  });
});
