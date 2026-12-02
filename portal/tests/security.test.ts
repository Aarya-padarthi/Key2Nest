import { describe, expect, it, beforeAll, afterAll } from "vitest";
import { admin, asUser, empId, login, loginAs, makeLoanOfficer, newEmployee, row, unique, userId, type Client } from "./helpers";

/**
 * Approved Security Profile Requirements V1.0 — positive and negative authorization tests.
 * Personas: Super Admin, Partner / Founder, Admin A and Admin B, Loan Officer 1 and Loan Officer 2,
 * plus Loan Officers created during the run. "DB:" checks query PostgreSQL directly as the
 * application role, with no application code involved.
 */
let sa: Client, founder: Client, adminA: Client, adminB: Client, lo1: Client, lo2: Client;
let E: Record<"sa" | "founder" | "adminA" | "adminB" | "lo1" | "lo2", string>;
beforeAll(async () => {
  [sa, founder, adminA, adminB, lo1, lo2] = await Promise.all(["superadmin", "founder", "opsadmin", "hradmin", "mlo", "mlo2"].map(login));
  const [a, b, c, d, e, f] = await Promise.all(["superadmin", "founder", "opsadmin", "hradmin", "mlo", "mlo2"].map(empId));
  E = { sa: a, founder: b, adminA: c, adminB: d, lo1: e, lo2: f };
});
const perms = async (c: Client, uid: string) => (await c.get(`/api/access/users/${uid}`)).data.permissions as string[];
const userRow = (id: string) => row<{ version: number; role: string; status: string }>("select version, role, status from portal_users where id = $1", [id]);
const profileRow = (key: string) => row<{ version: number; is_active: boolean }>("select version, is_active from roles where key = $1", [key]);
const searchTitles = async (c: Client, q: string) => ((await c.get(`/api/search?q=${encodeURIComponent(q)}`)).data as { type: string; title: string }[]).map((h) => `${h.type}:${h.title}`);

describe("Exactly four active security profiles", () => {
  it("has Super Admin, Partner / Founder, Admin and Loan Officer active and every earlier role inactive", async () => {
    const active = (await admin.query("select name from roles where is_active order by sort")).rows.map((r) => r.name);
    expect(active).toEqual(["Super Admin", "Partner / Founder", "Admin", "Loan Officer"]);
    const legacy = (await admin.query("select count(*)::int as n from roles where not is_active and name like '%(legacy, inactive)'")).rows[0].n;
    expect(legacy).toBe(9);
    const live = (await admin.query("select r.key, count(*)::int as n from portal_users u join roles r on r.key = u.role where u.status = 'active' group by 1 order by 1")).rows;
    expect(live.every((r) => ["super_admin", "founder", "admin", "loan_officer"].includes(r.key))).toBe(true);
    expect((await admin.query("select count(*)::int as n from portal_users u join roles r on r.key = u.role where u.status = 'active' and not r.is_active")).rows[0].n).toBe(0);
  });
});

describe("Super Admin — access across all portal modules", () => {
  it("can call every module's API and open every employee's confidential record", async () => {
    for (const p of ["/api/employees", "/api/tasks?scope=all", "/api/wiki?manage=1", "/api/documents", "/api/announcements?manage=1", "/api/dashboard", "/api/access/users", "/api/access/profiles",
      "/api/admin/audit", "/api/admin/workflows", "/api/r/company_licences", "/api/r/mlo_licences", "/api/r/training_records", "/api/r/compliance_exceptions", "/api/r/leads", "/api/r/loans", "/api/r/lenders",
      "/api/r/compensation_records", "/api/r/reconciliation_items", "/api/r/devices", "/api/r/security_exceptions", "/api/r/backup_records", "/api/export/employees", "/api/export/audit"]) {
      expect((await sa.raw(p)).status, p).toBe(200);
    }
    for (const id of Object.values(E)) {
      expect((await sa.get(`/api/employees/${id}`)).status).toBe(200);
      expect((await sa.get(`/api/employees/${id}/personnel`)).status).toBe(200);
    }
    expect((await sa.get("/api/employees")).data.length).toBe((await row<{ n: number }>("select count(*)::int as n from employees where archived_at is null")).n);
    expect((await sa.get("/api/r/leads")).data.length).toBe((await row<{ n: number }>("select count(*)::int as n from leads where archived_at is null")).n);
  });
  it("renders every page without a restriction notice", async () => {
    for (const p of ["/", "/employees", "/onboarding", "/tasks", "/approvals", "/wiki", "/documents", "/announcements", "/compliance", "/mortgage", "/finance", "/admin", "/admin?tab=profiles", "/admin/system", "/admin/security", "/admin/audit", "/admin/workflows", "/help"]) {
      const html = await (await sa.raw(p)).text();
      expect(html, p).not.toContain("Access restricted");
      expect(html, p).not.toContain("could not be loaded");
    }
  });
  it("holds every catalogued permission, yet is still authenticated, CSRF-checked, validated and audited", async () => {
    expect((await perms(sa, sa.userId)).length).toBe((await row<{ n: number }>("select count(*)::int as n from permission_catalog")).n);
    expect((await sa.raw("/api/employees", { method: "POST", body: "{}", headers: { "content-type": "application/json" }, noCsrf: true })).status).toBe(403);
    expect((await sa.send("POST", "/api/employees", { first_name: "" })).status).toBe(422);
    const before = (await row<{ n: number }>("select count(*)::int as n from audit_log where actor_user_id = $1", [sa.userId])).n;
    const e = await sa.send("POST", "/api/employees", newEmployee({ job_category: "management", designation: "Partner" }));
    expect(e.status).toBe(200);
    expect((await row<{ n: number }>("select count(*)::int as n from audit_log where actor_user_id = $1", [sa.userId])).n).toBeGreaterThan(before);
    await expect(asUser(sa.userId, (c) => c.query("delete from audit_log"))).rejects.toThrow(/permission denied/);
    await expect(asUser(sa.userId, (c) => c.query("select token_hash from sessions"))).rejects.toThrow(/permission denied/);
  });
});

describe("Partner / Founder", () => {
  it("can open Founder and Admin profiles", async () => {
    for (const id of [E.founder, E.adminA, E.adminB]) expect((await founder.get(`/api/employees/${id}`)).status).toBe(200);
  });
  it("sees Loan Officer professional fields only", async () => {
    const lo = (await founder.get(`/api/employees/${E.lo1}`)).data;
    expect(lo).toMatchObject({ first_name: "Harper", designation: "Mortgage Loan Originator", department: "Sales", employment_status: "active" });
    expect(lo.nmls_id).toBeTruthy();
    expect(lo.work_email).toContain("@key2nesthomeloans.com");
    for (const k of ["personal_email", "personal_phone", "emergency_contact", "confidential_notes"]) expect(Object.keys(lo)).not.toContain(k);
  });
  it("is denied confidential Loan Officer personnel information by API, page, document and database", async () => {
    expect((await founder.get(`/api/employees/${E.lo1}/personnel`)).status).toBe(403);
    expect((await founder.send("PATCH", `/api/employees/${E.lo1}/personnel`, { version: 1, confidential_notes: "x" })).status).toBe(403);
    expect((await founder.get(`/api/onboarding/${E.lo1}`)).status).toBe(404);
    const html = await (await founder.raw(`/employees/${E.lo1}`)).text();
    expect(html).toContain("Harper");
    for (const leak of ["harper@example.invalid", "Synthetic contact", "Synthetic Signed Offer Letter", "ARIVE (synthetic record)"]) expect(html, leak).not.toContain(leak);
    const doc = await row<{ id: string }>("select id from documents where title = 'Synthetic Signed Offer Letter'");
    expect((await founder.raw(`/api/documents/${doc.id}/file`)).status).toBe(404);
    // DB: only the founder's own confidential row is readable.
    const rows = await asUser(founder.userId, (c) => c.query("select employee_id from personnel_records"));
    expect(rows.rows.map((r) => r.employee_id)).toEqual([E.founder]);
    expect((await asUser(founder.userId, (c) => c.query("select 1 from employee_system_access"))).rowCount).toBe(0);
  });
  it("has no system administration or security configuration by status alone", async () => {
    for (const p of ["/api/access/users", "/api/access/profiles", "/api/admin/audit", "/api/r/compensation_records", "/api/r/devices", "/api/export/employees"]) expect((await founder.get(p)).status, p).toBe(403);
    expect((await founder.send("POST", "/api/employees", newEmployee())).status).toBe(403);
    expect((await founder.send("PATCH", `/api/access/users/${lo1.userId}`, { version: 1, status: "suspended" })).status).toBe(403);
    expect((await founder.send("POST", "/api/access/profiles", { name: "Founder made" })).status).toBe(403);
    expect((await founder.send("PATCH", "/api/admin/settings/session.idle_minutes", { version: 1, value: 60 })).status).toBe(403);
    expect((await founder.get("/api/dashboard")).data.kind).toBe("management");
  });
});

describe("Admin", () => {
  let created = "";
  it("creates, views and updates Loan Officer profiles", async () => {
    const res = await adminA.send("POST", "/api/employees", newEmployee());
    expect(res.status).toBe(200);
    created = res.data.id;
    const e = (await adminA.get(`/api/employees/${created}`)).data;
    expect(e.record_group).toBe("loan_officer");
    expect((await adminA.send("PATCH", `/api/employees/${created}`, { version: e.version, designation: "Senior Loan Officer" })).status).toBe(200);
    expect((await adminA.get(`/api/employees/${E.lo1}`)).status).toBe(200);
    expect((await adminA.get(`/api/employees/${E.adminB}`)).status).toBe(200); // Admin profiles are viewable
    expect((await adminA.get(`/api/onboarding/${created}`)).status).toBe(200);
    expect((await adminA.send("POST", "/api/r/mlo_licences", { employee_id: created, state: "TX", licence_type: "MLO", status: "pending", sponsorship_status: "requested" })).status).toBe(200);
    // A new employee gets no portal access automatically.
    expect((await row<{ n: number }>("select count(*)::int as n from portal_users where employee_id = $1", [created])).n).toBe(0);
  });
  it("is denied Founder profiles everywhere: API, list, search, export, dropdowns, user list and database", async () => {
    expect((await adminA.get(`/api/employees/${E.founder}`)).status).toBe(404);
    expect((await adminA.send("PATCH", `/api/employees/${E.founder}`, { version: 1, designation: "x" })).status).toBe(404);
    expect((await adminA.get(`/api/employees/${E.founder}/personnel`)).status).toBe(403);
    expect((await adminA.get("/api/employees")).data.some((e: any) => e.record_group === "founder")).toBe(false);
    expect(await searchTitles(adminA, "Sample-Founder")).toEqual([]);
    expect(await searchTitles(adminA, "Avery")).toEqual([]);
    expect(await (await adminA.raw("/api/export/employees")).text()).not.toContain("Sample-Founder");
    expect((await adminA.get("/api/access/users")).data.some((u: any) => u.email.includes("founder"))).toBe(false);
    for (const p of ["/employees", "/employees?new=1", "/tasks?new=1", "/admin", "/compliance?tab=mlo"]) expect(await (await adminA.raw(p)).text(), p).not.toContain("Sample-Founder");
    expect((await adminA.send("POST", "/api/r/training_records", { employee_id: E.founder, name: "Probe", status: "required" })).status).toBe(403);
    // DB
    expect((await asUser(adminA.userId, (c) => c.query("select 1 from employees where record_group = 'founder'"))).rowCount).toBe(0);
    expect((await asUser(adminA.userId, (c) => c.query("select 1 from user_directory where employee_id = $1", [E.founder]))).rowCount).toBe(0);
    expect((await asUser(adminA.userId, (c) => c.query("select 1 from portal_users where employee_id = $1", [E.founder]))).rowCount).toBe(0);
    expect((await asUser(adminA.userId, (c) => c.query("update employees set designation = 'x' where id = $1", [E.founder]))).rowCount).toBe(0);
  });
  it("cannot create or move records into groups outside its edit scope, or edit Admin records", async () => {
    expect((await adminA.send("POST", "/api/employees", newEmployee({ job_category: "management", designation: "Partner" }))).status).toBe(403);
    expect((await adminA.send("POST", "/api/employees", newEmployee({ record_group: "founder" }))).status).toBe(403);
    expect((await adminA.send("POST", "/api/employees", newEmployee({ record_group: "admin" }))).status).toBe(403);
    const e = (await adminA.get(`/api/employees/${created}`)).data;
    expect((await adminA.send("PATCH", `/api/employees/${created}`, { version: e.version, record_group: "founder" })).status).toBe(403);
    const b = (await adminA.get(`/api/employees/${E.adminB}`)).data;
    expect((await adminA.send("PATCH", `/api/employees/${E.adminB}`, { version: b.version, designation: "x" })).status).toBeGreaterThanOrEqual(403);
    await expect(asUser(adminA.userId, (c) => c.query("update employees set record_group = 'founder' where id = $1", [created]))).rejects.toThrow(/row-level security/);
  });
  it("has no confidential personnel, finance, audit or system configuration access by default", async () => {
    expect((await adminA.get(`/api/employees/${E.lo1}/personnel`)).status).toBe(403);
    for (const p of ["/api/r/compensation_records", "/api/admin/audit", "/api/r/devices", "/api/r/leads", "/api/export/audit"]) expect((await adminA.get(p)).status, p).toBe(403);
    expect((await adminA.get("/api/dashboard")).data.kind).toBe("admin");
  });
  it("sees confidential personnel records only after explicit authorisation, and never a Founder's", async () => {
    expect((await sa.send("POST", `/api/access/users/${adminB.userId}/overrides`, { module: "personnel", action: "view", effect: "grant", reason: "Approved for HR administration (test)" })).status).toBe(200);
    try {
      expect((await adminB.get(`/api/employees/${E.lo1}/personnel`)).status).toBe(200);
      expect((await adminB.get(`/api/employees/${E.founder}/personnel`)).status).toBe(403);
      expect((await asUser(adminB.userId, (c) => c.query("select 1 from personnel_records where employee_id = $1", [E.founder]))).rowCount).toBe(0);
      expect((await adminA.get(`/api/employees/${E.lo1}/personnel`)).status).toBe(403); // the grant is individual
    } finally {
      expect((await sa.send("DELETE", `/api/access/users/${adminB.userId}/overrides`, { module: "personnel", action: "view" })).status).toBe(200);
    }
    expect((await adminB.get(`/api/employees/${E.lo1}/personnel`)).status).toBe(403);
  });
});

describe("Loan Officer — strict individual isolation (two distinct LO accounts)", () => {
  it("can access their own profile, licences, training, tasks, mortgage records and onboarding", async () => {
    expect((await lo1.get(`/api/employees/${E.lo1}`)).data.first_name).toBe("Harper");
    expect((await lo1.get(`/api/employees/${E.lo1}/personnel`)).status).toBe(200);
    const lic = (await lo1.get("/api/r/mlo_licences")).data;
    expect(lic.length).toBeGreaterThan(0);
    expect(lic.every((l: any) => l.employee_id === E.lo1)).toBe(true);
    expect((await lo1.get("/api/r/training_records")).data.every((t: any) => t.employee_id === E.lo1)).toBe(true);
    expect((await lo1.get("/api/tasks")).status).toBe(200);
    const leads = (await lo1.get("/api/r/leads")).data;
    expect(leads.length).toBeGreaterThan(0);
    expect(leads.every((l: any) => l.assigned_mlo_id === E.lo1)).toBe(true);
    expect((await lo1.raw("/profile")).status).toBe(200);
    expect(await perms(lo1, lo1.userId)).toEqual(await perms(sa, lo1.userId)); // may preview their own effective access
    const fresh = await makeLoanOfficer(adminA);
    const own = await fresh.client.get(`/api/onboarding/${fresh.employeeId}`);
    expect(own.status).toBe(200);
    expect(own.data.stages.every((s: any) => s.employee_id === fresh.employeeId)).toBe(true);
  });
  it("cannot access another Loan Officer's profile or records", async () => {
    expect((await lo2.get(`/api/employees/${E.lo1}`)).status).toBe(404);
    expect((await lo2.get(`/api/employees/${E.lo1}/personnel`)).status).toBe(403);
    expect((await lo2.get(`/api/onboarding/${E.lo1}`)).status).toBe(404);
    expect((await lo2.get(`/api/access/users/${lo1.userId}`)).status).toBe(403);
    expect((await lo2.send("PATCH", `/api/employees/${E.lo1}`, { version: 1, designation: "x" })).status).toBe(403);
    expect((await lo2.send("DELETE", `/api/employees/${E.lo1}`)).status).toBe(403);
    const list = (await lo2.get("/api/employees")).data;
    expect(list.map((e: any) => e.id)).toEqual([E.lo2]);
    expect((await lo2.get("/api/r/mlo_licences")).data.every((l: any) => l.employee_id === E.lo2)).toBe(true);
    expect((await lo2.get("/api/r/training_records")).data.every((l: any) => l.employee_id === E.lo2)).toBe(true);
    expect((await lo2.get("/api/r/leads")).data.every((l: any) => l.assigned_mlo_id === E.lo2)).toBe(true);
    expect((await lo2.get("/api/r/loans")).data.every((l: any) => l.assigned_mlo_id === E.lo2)).toBe(true);
    const page = await (await lo2.raw(`/employees/${E.lo1}`)).text();
    expect(page).toContain("Not found");
    expect(page).not.toContain("Harper");
  });
  it("cannot access Admin or Founder profiles", async () => {
    for (const id of [E.adminA, E.adminB, E.founder, E.sa]) {
      expect((await lo1.get(`/api/employees/${id}`)).status, id).toBe(404);
      expect((await lo1.get(`/api/employees/${id}/personnel`)).status).toBe(403);
      const page = await (await lo1.raw(`/employees/${id}`)).text();
      expect(page).toContain("Not found");
    }
  });
  it("cannot discover other employees through search, dropdowns, dashboards, notifications, exports or attribution", async () => {
    for (const q of ["Sample", "Indigo", "Avery", "Devon", "Emery", "K2N-E-", "synthetic.", "Sales", "Originator"]) {
      const hits = (await lo1.get(`/api/search?q=${encodeURIComponent(q)}`)).data as { type: string; title: string; href: string }[];
      const people = hits.filter((h) => h.type === "Employee");
      expect(people.every((h) => h.href === `/employees/${E.lo1}`), q).toBe(true);
    }
    const others = ["Indigo", "Sample-Founder", "Sample-Ops", "Sample-HR", "Sample-Admin", "Sample-NewMLO", "Avery", "Devon", "Emery", "Blake"];
    for (const p of ["/", "/tasks", "/tasks?new=1", "/wiki", "/documents", "/announcements", "/compliance", "/mortgage", "/mortgage?tab=loans", "/profile", "/help"]) {
      const html = await (await lo1.raw(p)).text();
      for (const name of others) expect(html, `${p} leaks ${name}`).not.toContain(name);
    }
    for (const api of ["/api/dashboard", "/api/notifications", "/api/tasks", "/api/announcements", "/api/wiki", "/api/documents", "/api/r/leads", "/api/r/loans", "/api/employees"]) {
      const body = JSON.stringify((await lo1.get(api)).data);
      for (const name of others) expect(body, `${api} leaks ${name}`).not.toContain(name);
    }
    for (const p of ["/api/export/employees", "/api/export/tasks", "/api/export/mlo_licences", "/api/export/audit", "/api/access/users", "/api/access/profiles", "/api/admin/workflows"]) expect((await lo1.get(p)).status, p).toBe(403);
    const dash = (await lo1.get("/api/dashboard")).data;
    expect(dash.kind).toBe("employee"); // personal workspace
    expect(dash.sections.map((s: any) => s.title)).toEqual(["My pipeline"]); // no people, licensing or finance aggregates
    expect(dash.missing).toEqual([]);
  });
  it("is denied company-wide finance, management information, user administration and configuration", async () => {
    for (const p of ["/api/r/compensation_records", "/api/r/reconciliation_items", "/api/r/company_licences", "/api/r/compliance_exceptions", "/api/r/devices", "/api/admin/audit", "/api/access/users"]) expect((await lo1.get(p)).status, p).toBe(403);
    expect((await lo1.send("PATCH", "/api/admin/settings/session.idle_minutes", { version: 1, value: 60 })).status).toBe(403);
    for (const p of ["/finance", "/admin", "/admin/system", "/admin/security", "/admin/audit", "/onboarding", "/approvals"]) expect(await (await lo1.raw(p)).text(), p).toContain("Access restricted");
  });
  it("DB: the database itself returns only the Loan Officer's own rows", async () => {
    const count = (sql: string, uid = lo2.userId) => asUser(uid, async (c) => (await c.query(sql)).rows);
    expect((await count("select id from employees")).map((r) => r.id)).toEqual([E.lo2]);
    expect((await count("select employee_id from personnel_records")).map((r) => r.employee_id)).toEqual([E.lo2]);
    expect((await count("select id from portal_users")).map((r) => r.id)).toEqual([lo2.userId]);
    expect((await count("select id from user_directory")).map((r) => r.id)).toEqual([lo2.userId]);
    expect((await count("select distinct employee_id from mlo_licences")).map((r) => r.employee_id)).toEqual([E.lo2]);
    expect((await count("select distinct employee_id from training_records")).every((r) => r.employee_id === E.lo2)).toBe(true);
    expect((await count("select distinct assigned_mlo_id from leads")).map((r) => r.assigned_mlo_id)).toEqual([E.lo2]);
    expect((await count("select distinct assigned_mlo_id from loans")).map((r) => r.assigned_mlo_id)).toEqual([E.lo2]);
    for (const t of ["onboarding_stages", "onboarding_instances", "compensation_records", "reconciliation_items", "company_licences", "audit_log", "user_permission_overrides", "employee_system_access", "devices", "outbox", "integrations"]) {
      expect((await count(`select 1 from ${t}`)).length, t).toBe(0);
    }
    expect((await count("select key from roles")).map((r) => r.key)).toEqual(["loan_officer"]);
    expect((await count("select 1 from wiki_articles where status <> 'published' or audience <> 'general'")).length).toBe(0);
    expect((await count("select 1 from folders where access_module <> 'documents'")).length).toBe(0);
    expect((await asUser(lo2.userId, (c) => c.query("update employees set designation = 'x'"))).rowCount).toBe(0);
    expect((await asUser(lo2.userId, (c) => c.query("update mlo_licences set status = 'active'"))).rowCount).toBe(0);
  });
});

describe("Documents", () => {
  it("gives Loan Officers general documents only", async () => {
    const d = (await lo1.get("/api/documents")).data;
    const paths = d.folders.map((f: any) => f.path as string);
    expect(paths.length).toBeGreaterThan(0);
    expect(paths.every((p: string) => p.startsWith("05_Business_Resources") || p === "01_People_and_Onboarding" || p === "01_People_and_Onboarding/Team_Culture")).toBe(true);
    expect(d.documents.map((x: any) => x.title)).toContain("Synthetic Employee Handbook Placeholder");
    for (const t of ["Synthetic Compensation Summary", "Synthetic Signed Offer Letter", "Synthetic Licence Certificate TX"]) {
      const doc = await row<{ id: string; folder_id: string }>("select id, folder_id from documents where title = $1", [t]);
      for (const c of [lo1, lo2]) {
        expect((await c.get(`/api/documents/${doc.id}`)).status, t).toBe(404);
        expect((await c.raw(`/api/documents/${doc.id}/file?download=1`)).status, t).toBe(404);
        expect((await c.get(`/api/documents?folder=${doc.folder_id}`)).data.documents).toEqual([]);
      }
      expect(await searchTitles(lo1, t)).toEqual([]);
    }
    expect((await lo1.upload("/api/documents", { folder_id: d.folders[0].id, title: "LO upload", file: new Blob(["x"], { type: "text/plain" }) })).status).toBe(403);
  });
  it("keeps personnel folders of out-of-scope employees closed even to an Admin who holds personnel access", async () => {
    await sa.send("POST", `/api/access/users/${adminB.userId}/overrides`, { module: "personnel", action: "view", effect: "grant", reason: "test" });
    try {
      const folders = (await adminB.get("/api/documents")).data.folders.map((f: any) => f.path as string);
      const founderCode = (await row<{ employee_code: string }>("select employee_code from employees where id = $1", [E.founder])).employee_code;
      const loCode = (await row<{ employee_code: string }>("select employee_code from employees where id = $1", [E.lo1])).employee_code;
      expect(folders).toContain(`01_People_and_Onboarding/Personnel_Records/${loCode}`);
      expect(folders).not.toContain(`01_People_and_Onboarding/Personnel_Records/${founderCode}`);
    } finally {
      await sa.send("DELETE", `/api/access/users/${adminB.userId}/overrides`, { module: "personnel", action: "view" });
    }
  });
});

describe("Common access for every approved profile, and content classification", () => {
  it("gives all four profiles Home, announcements, general wiki, general documents, own profile, tasks and help", async () => {
    const own = { sa: E.sa, founder: E.founder, adminA: E.adminA, lo1: E.lo1 };
    for (const [name, c] of Object.entries({ sa, founder, adminA, lo1 })) {
      expect((await c.get("/api/dashboard")).status, name).toBe(200);
      expect((await c.get("/api/announcements")).data.map((a: any) => a.title), name).toContain("Welcome to the Key2Nest Internal Portal");
      expect((await c.get("/api/wiki")).data.map((a: any) => a.title), name).toContain("Welcome to the K2N Wiki");
      expect((await c.get("/api/documents")).data.documents.map((d: any) => d.title), name).toContain("Synthetic Employee Handbook Placeholder");
      expect((await c.get(`/api/employees/${own[name as keyof typeof own]}`)).status, name).toBe(200);
      expect((await c.get("/api/tasks")).status, name).toBe(200);
      for (const p of ["/", "/wiki", "/documents", "/announcements", "/profile", "/tasks", "/help"]) {
        const html = await (await c.raw(p)).text();
        expect(html, `${name} ${p}`).not.toContain("Access restricted");
        expect(html, `${name} ${p}`).not.toContain("could not be loaded");
      }
    }
  });
  it("denies unclassified and management-audience content to Loan Officers until classified as general", async () => {
    const title = `Management note ${unique()}`;
    const a = await adminA.send("POST", "/api/wiki", { title, category: "Company information", body: "MGMT-SECRET-BODY" });
    expect((await adminA.send("POST", `/api/wiki/${a.data.id}/action`, { action: "submit", version: 1 })).status).toBe(409); // unclassified → not publishable
    await adminA.send("PATCH", `/api/wiki/${a.data.id}`, { version: 1, audience: "management" });
    await adminA.send("POST", `/api/wiki/${a.data.id}/action`, { action: "submit", version: 2 });
    expect((await founder.send("POST", `/api/wiki/${a.data.id}/action`, { action: "approve", version: 3 })).status).toBe(200);
    for (const c of [founder, adminB, sa]) expect((await c.get(`/api/wiki/${a.data.slug}`)).status).toBe(200);
    for (const c of [lo1, lo2]) {
      expect((await c.get(`/api/wiki/${a.data.slug}`)).status).toBe(404);
      expect((await c.get("/api/wiki")).data.map((x: any) => x.title)).not.toContain(title);
      expect(await searchTitles(c, "MGMT-SECRET-BODY")).toEqual([]);
      expect(await searchTitles(c, title)).toEqual([]);
    }
    // Reclassifying returns it to draft; once approved as general, Loan Officers can read it.
    await adminA.send("PATCH", `/api/wiki/${a.data.id}`, { version: 4, audience: "general" });
    await adminA.send("POST", `/api/wiki/${a.data.id}/action`, { action: "submit", version: 5 });
    expect((await lo1.get(`/api/wiki/${a.data.slug}`)).status).toBe(404);
    await founder.send("POST", `/api/wiki/${a.data.id}/action`, { action: "approve", version: 6 });
    expect((await lo1.get(`/api/wiki/${a.data.slug}`)).status).toBe(200);
  });
});

describe("Dynamic security profiles", () => {
  let key = "", lo: Awaited<ReturnType<typeof makeLoanOfficer>>;
  const name = `Processor Trial ${unique()}`;
  beforeAll(async () => { lo = await makeLoanOfficer(adminA); });
  afterAll(async () => {
    // leave the database with exactly the four approved active profiles
    await admin.query("update portal_users set role = 'loan_officer' where role like 'custom_%'");
    await admin.query("update roles set is_active = false where key like 'custom_%'");
  });

  it("creates a custom profile with minimum access, inactive, without any code change", async () => {
    const res = await sa.send("POST", "/api/access/profiles", { name, description: "Synthetic future profile" });
    expect(res.status).toBe(200);
    key = res.data.key;
    const p = (await sa.get("/api/access/profiles")).data.find((x: any) => x.key === key);
    expect(p).toMatchObject({ is_active: false, is_system: false, full_access: false, permissions: [], employee_view_groups: [], employee_edit_groups: [], manageable_profiles: [] });
    expect((await sa.send("POST", "/api/access/profiles", { name })).status).toBe(409);
    // an inactive profile cannot be assigned
    const u = await userRow(lo.userId);
    expect((await sa.send("PATCH", `/api/access/users/${lo.userId}`, { version: u.version, role: key })).status).toBe(409);
  });
  it("configures module, action and record-scope permissions and applies them on the next request", async () => {
    for (const [module, action] of [["wiki", "view"], ["tasks", "view"], ["employees", "view"]]) {
      expect((await sa.send("POST", `/api/access/profiles/${key}/permissions`, { module, action, granted: true })).status).toBe(200);
    }
    let p = await profileRow(key);
    expect((await sa.send("PATCH", `/api/access/profiles/${key}`, { version: p.version, employee_edit_groups: ["staff"], employee_view_groups: [] })).status).toBe(422); // edit ⊄ view
    expect((await sa.send("PATCH", `/api/access/profiles/${key}`, { version: p.version, employee_view_groups: ["staff"], dashboard: "personal" })).status).toBe(200);
    p = await profileRow(key);
    expect((await sa.send("PATCH", `/api/access/profiles/${key}`, { version: p.version, is_active: true })).status).toBe(200);
    const u = await userRow(lo.userId);
    expect((await lo.client.get("/api/r/leads")).status).toBe(200); // still a Loan Officer
    expect((await sa.send("PATCH", `/api/access/users/${lo.userId}`, { version: u.version, role: key })).status).toBe(200);
    // same session, no deployment, no re-login:
    expect((await lo.client.get("/api/r/leads")).status).toBe(403);
    expect((await lo.client.get("/api/wiki")).status).toBe(200);
    expect(await perms(sa, lo.userId)).toEqual(["employees.view", "tasks.view", "wiki.view"]);
    const visible = (await lo.client.get("/api/employees")).data;
    expect(visible.every((e: any) => e.record_group === "staff" || e.id === lo.employeeId)).toBe(true);
    expect(visible.some((e: any) => e.record_group === "staff")).toBe(true);
    // revoking a profile permission is immediate too
    expect((await sa.send("POST", `/api/access/profiles/${key}/permissions`, { module: "wiki", action: "view", granted: false })).status).toBe(200);
    expect((await lo.client.get("/api/wiki")).status).toBe(403);
  });
  it("clones a profile, and deactivates only when unused", async () => {
    const clone = await sa.send("POST", "/api/access/profiles", { name: `${name} copy`, clone_from: key });
    expect(clone.status).toBe(200);
    const c = (await sa.get("/api/access/profiles")).data.find((x: any) => x.key === clone.data.key);
    expect(c).toMatchObject({ is_active: false, permissions: ["employees.view", "tasks.view"], employee_view_groups: ["staff"] });
    expect((await sa.send("POST", "/api/access/profiles", { name: "Super clone", clone_from: "super_admin" })).status).toBe(403);
    let p = await profileRow(key);
    expect((await sa.send("PATCH", `/api/access/profiles/${key}`, { version: p.version, is_active: false })).status).toBe(409); // still assigned
    const u = await userRow(lo.userId);
    expect((await sa.send("PATCH", `/api/access/users/${lo.userId}`, { version: u.version, role: "loan_officer" })).status).toBe(200);
    p = await profileRow(key);
    expect((await sa.send("PATCH", `/api/access/profiles/${key}`, { version: p.version, is_active: false })).status).toBe(200);
    expect((await lo.client.get("/api/r/leads")).status).toBe(200);
    for (const k of ["super_admin", "founder", "admin", "loan_officer"]) {
      expect((await sa.send("PATCH", `/api/access/profiles/${k}`, { version: (await profileRow(k)).version, is_active: false })).status, k).toBeGreaterThanOrEqual(403);
    }
    expect((await admin.query("select count(*)::int as n from roles where is_active")).rows[0].n).toBe(4);
  });
  it("shows the profile's permission history", async () => {
    const h = (await sa.get(`/api/access/profiles/${key}`)).data.map((x: any) => x.action);
    expect(h).toEqual(expect.arrayContaining(["profile.created", "profile.permission_granted", "profile.permission_revoked", "profile.updated"]));
    expect((await lo1.get(`/api/access/profiles/${key}`)).status).toBe(403);
  });
});

describe("Individual permission overrides and effective permission resolution", () => {
  let lo: Awaited<ReturnType<typeof makeLoanOfficer>>;
  beforeAll(async () => { lo = await makeLoanOfficer(adminA); });
  const over = (c: Client, body: object, method = "POST") => c.send(method, `/api/access/users/${lo.userId}/overrides`, body);

  it("resolves the approved profiles to exactly their configured permissions", async () => {
    expect(await perms(sa, lo.userId)).toEqual(["announcements.view", "documents.view", "employees.view", "mortgage.create", "mortgage.edit", "mortgage.view", "tasks.create", "tasks.edit", "tasks.view", "wiki.view"]);
    const f = await perms(sa, founder.userId);
    for (const p of ["employees.view", "wiki.approve", "announcements.approve", "mortgage.view_all", "compliance.view"]) expect(f).toContain(p);
    for (const p of ["personnel.view", "finance.view", "access.view", "access.edit", "access.manage", "admin.manage", "audit.view", "employees.edit", "employees.create"]) expect(f).not.toContain(p);
    const a = await perms(sa, adminA.userId);
    for (const p of ["employees.create", "employees.edit", "onboarding.manage", "compliance.manage", "documents.edit", "access.view", "access.edit"]) expect(a).toContain(p);
    for (const p of ["personnel.view", "finance.view", "access.manage", "admin.manage", "audit.view", "mortgage.view", "security.view"]) expect(a).not.toContain(p);
  });
  it("adds an individual grant, lets an explicit denial win, and restores on removal — all immediately", async () => {
    expect((await lo.client.get("/api/export/employees")).status).toBe(403);
    expect((await over(adminA, { module: "employees", action: "export", effect: "grant", reason: "Approved (test)" })).status).toBe(200);
    const csv = await lo.client.raw("/api/export/employees");
    expect(csv.status).toBe(200);
    const lines = (await csv.text()).trim().split("\r\n");
    expect(lines.length).toBe(2); // header + their own record: a grant never widens record scope
    expect(lines[1]).toContain(lo.code);
    // explicit denial of something the profile grants
    expect((await lo.client.get("/api/r/leads")).status).toBe(200);
    expect((await over(adminA, { module: "mortgage", action: "view", effect: "deny", reason: "Restricted pending review (test)" })).status).toBe(200);
    expect((await lo.client.get("/api/r/leads")).status).toBe(403);
    expect((await asUser(lo.userId, (c) => c.query("select 1 from leads"))).rowCount).toBe(0);
    // a grant recorded over the same permission replaces the denial only when re-entered as a grant; deny wins while present
    const eff = (await sa.get(`/api/access/users/${lo.userId}`)).data;
    expect(eff.permissions).toContain("employees.export");
    expect(eff.permissions).not.toContain("mortgage.view");
    expect(eff.overrides.map((o: any) => `${o.effect}:${o.module}.${o.action}`).sort()).toEqual(["deny:mortgage.view", "grant:employees.export"]);
    expect((await over(adminA, { module: "mortgage", action: "view" }, "DELETE")).status).toBe(200);
    expect((await over(adminA, { module: "employees", action: "export" }, "DELETE")).status).toBe(200);
    expect((await lo.client.get("/api/r/leads")).status).toBe(200);
    expect((await lo.client.get("/api/export/employees")).status).toBe(403);
    expect((await over(adminA, { module: "employees", action: "export", effect: "grant" })).status).toBe(422); // a reason is mandatory
  });
  it("DB: a denial beats both the profile and a grant in the database resolution itself", async () => {
    const can = async () => (await admin.query("select user_can($1,'wiki','view') as ok", [lo.userId])).rows[0].ok;
    expect(await can()).toBe(true);
    await admin.query("insert into user_permission_overrides (user_id, module, action, effect) values ($1,'wiki','view','deny')", [lo.userId]);
    expect(await can()).toBe(false);
    expect((await asUser(lo.userId, (c) => c.query("select 1 from wiki_articles"))).rowCount).toBe(0);
    await admin.query("delete from user_permission_overrides where user_id = $1", [lo.userId]);
    expect(await can()).toBe(true);
  });
});

describe("Unauthorized assignment and privilege escalation", () => {
  let lo: Awaited<ReturnType<typeof makeLoanOfficer>>;
  beforeAll(async () => { lo = await makeLoanOfficer(adminA); });
  const assign = async (c: Client, uid: string, role: string) => c.send("PATCH", `/api/access/users/${uid}`, { version: (await userRow(uid)).version, role });

  it("an Admin can administer Loan Officer accounts within delegated limits", async () => {
    const u = await userRow(lo.userId);
    expect((await adminA.send("PATCH", `/api/access/users/${lo.userId}`, { version: u.version, status: "suspended" })).status).toBe(200);
    expect((await lo.client.get("/api/auth/session")).status).toBe(401); // immediate revocation
    expect((await adminA.send("PATCH", `/api/access/users/${lo.userId}`, { version: u.version + 1, status: "active" })).status).toBe(200);
    lo.client = await loginAs(lo.userId);
    expect((await assign(adminA, lo.userId, "loan_officer")).status).toBe(200);
  });
  it("an Admin cannot promote anyone — themselves or another person — to Super Admin, Founder or Admin", async () => {
    for (const role of ["super_admin", "founder", "admin"]) {
      expect((await assign(adminA, lo.userId, role)).status, role).toBe(403);
      expect((await assign(adminA, adminA.userId, role)).status, role).toBe(403);
    }
    expect((await adminA.send("POST", "/api/access/users", { employee_id: E.adminB, role: "super_admin", status: "active" })).status).toBeGreaterThanOrEqual(403);
    expect((await userRow(lo.userId)).role).toBe("loan_officer");
    expect((await userRow(adminA.userId)).role).toBe("admin");
  });
  it("an Admin cannot touch Admin, Founder or Super Admin accounts", async () => {
    for (const target of [adminB.userId, sa.userId]) {
      const u = await userRow(target);
      expect((await adminA.send("PATCH", `/api/access/users/${target}`, { version: u.version, status: "suspended" })).status).toBe(403);
      expect((await adminA.send("POST", `/api/access/users/${target}/overrides`, { module: "wiki", action: "view", effect: "deny", reason: "probe" })).status).toBe(403);
    }
    const f = await userRow(founder.userId);
    expect((await adminA.send("PATCH", `/api/access/users/${founder.userId}`, { version: f.version, status: "suspended" })).status).toBe(404); // not even visible
    expect((await adminA.get(`/api/access/users/${founder.userId}`)).status).toBe(404);
    expect((await userRow(adminB.userId)).status).toBe("active");
  });
  it("an Admin cannot grant permissions beyond delegated authority, or change their own", async () => {
    const o = (c: Client, uid: string, module: string, action: string, effect = "grant") => c.send("POST", `/api/access/users/${uid}/overrides`, { module, action, effect, reason: "probe" });
    for (const [m, a] of [["finance", "view"], ["personnel", "view"], ["access", "manage"], ["access", "edit"], ["admin", "manage"], ["audit", "view"], ["mortgage", "view_all"], ["wiki", "approve"]]) {
      expect((await o(adminA, lo.userId, m, a)).status, `${m}.${a}`).toBe(403);
    }
    expect((await o(adminA, adminA.userId, "finance", "view")).status).toBe(403);
    expect((await o(adminA, adminA.userId, "wiki", "view", "deny")).status).toBe(403);
    expect((await o(lo1, lo2.userId, "wiki", "view", "deny")).status).toBe(403);
    expect((await o(founder, lo.userId, "wiki", "view")).status).toBe(403);
    expect((await row<{ n: number }>("select count(*)::int as n from user_permission_overrides where user_id in ($1,$2)", [lo.userId, adminA.userId])).n).toBe(0);
    // without access.manage an Admin cannot manage profiles at all
    expect((await adminA.send("POST", "/api/access/profiles", { name: "Sneaky" })).status).toBe(403);
    expect((await adminA.send("POST", "/api/access/profiles/loan_officer/permissions", { module: "employees", action: "export", granted: true })).status).toBe(403);
  });

  describe("an Admin who has been authorised to manage profiles (access.manage granted individually)", () => {
    let custom = "";
    beforeAll(async () => {
      expect((await sa.send("POST", `/api/access/users/${adminA.userId}/overrides`, { module: "access", action: "manage", effect: "grant", reason: "Delegated profile management (test)" })).status).toBe(200);
    });
    afterAll(async () => {
      await sa.send("DELETE", `/api/access/users/${adminA.userId}/overrides`, { module: "access", action: "manage" });
      await admin.query("update roles set is_active = false where key like 'custom_%'");
    });
    const grant = (key: string, module: string, action: string, granted = true) => adminA.send("POST", `/api/access/profiles/${key}/permissions`, { module, action, granted });

    it("can create a custom profile inside their own authority", async () => {
      const res = await adminA.send("POST", "/api/access/profiles", { name: `Delegated ${unique()}` });
      expect(res.status).toBe(200);
      custom = res.data.key;
      expect((await grant(custom, "wiki", "view")).status).toBe(200);
      expect((await grant(custom, "employees", "view")).status).toBe(200);
      const p = await profileRow(custom);
      expect((await adminA.send("PATCH", `/api/access/profiles/${custom}`, { version: p.version, employee_view_groups: ["loan_officer"] })).status).toBe(200);
    });
    it("cannot put anything beyond their authority into it", async () => {
      for (const [m, a] of [["finance", "view"], ["personnel", "view"], ["access", "manage"], ["access", "view"], ["admin", "manage"], ["audit", "view"], ["security", "view"], ["mortgage", "view_all"], ["wiki", "approve"]]) {
        expect((await grant(custom, m, a)).status, `${m}.${a}`).toBe(403);
      }
      let p = await profileRow(custom);
      expect((await adminA.send("PATCH", `/api/access/profiles/${custom}`, { version: p.version, employee_view_groups: ["founder"] })).status).toBe(403);
      expect((await adminA.send("PATCH", `/api/access/profiles/${custom}`, { version: p.version, manageable_profiles: ["loan_officer"] })).status).toBe(403);
      expect((await adminA.send("PATCH", `/api/access/profiles/${custom}`, { version: p.version, is_active: true })).status).toBe(403); // activation is a Super Admin decision
      p = await profileRow(custom);
      expect(p.is_active).toBe(false);
      expect((await row<{ p: string[] }>("select array_agg(module || '.' || action order by module, action) as p from role_permissions where role = $1", [custom])).p).toEqual(["employees.view", "wiki.view"]);
    });
    it("cannot modify protected system profiles or the profile they belong to (indirect self-elevation)", async () => {
      for (const key of ["admin", "super_admin", "founder", "loan_officer"]) {
        expect((await grant(key, "employees", "export")).status, key).toBe(403);
        expect((await grant(key, "tasks", "view", false)).status, key).toBe(403);
        expect((await adminA.send("PATCH", `/api/access/profiles/${key}`, { version: (await profileRow(key)).version, employee_view_groups: ["founder", "admin", "loan_officer", "staff"] })).status, key).toBe(403);
      }
      for (const source of ["admin", "founder", "super_admin"]) expect((await adminA.send("POST", "/api/access/profiles", { name: `Clone ${source} ${unique()}`, clone_from: source })).status, source).toBe(403);
      expect((await assign(adminA, adminA.userId, custom)).status).toBe(403); // cannot move themselves
      expect((await assign(adminA, adminB.userId, custom)).status).toBe(403); // nor a fellow Admin
      expect(await perms(sa, adminA.userId)).not.toContain("finance.view");
    });
    it("DB: the same limits hold when the Admin bypasses the application entirely", async () => {
      const as = <T>(fn: (c: import("pg").PoolClient) => Promise<T>) => asUser(adminA.userId, fn);
      await expect(as((c) => c.query("insert into role_permissions values ('admin','finance','view')"))).rejects.toThrow(/row-level security/);
      await expect(as((c) => c.query("insert into role_permissions values ($1,'finance','view')", [custom]))).rejects.toThrow(/row-level security/);
      await expect(as((c) => c.query("insert into role_permissions values ('loan_officer','employees','export')"))).rejects.toThrow(/row-level security/);
      expect((await as((c) => c.query("delete from role_permissions where role = 'loan_officer'"))).rowCount).toBe(0);
      expect((await as((c) => c.query("update roles set employee_view_groups = '{founder,admin,loan_officer,staff}' where key = 'admin'"))).rowCount).toBe(0);
      await expect(as((c) => c.query("update roles set full_access = true where key = $1", [custom]))).rejects.toThrow(/Super Admin/);
      await expect(as((c) => c.query("update roles set manageable_profiles = '{admin}' where key = $1", [custom]))).rejects.toThrow(/Super Admin/);
      await expect(as((c) => c.query("update roles set employee_view_groups = '{founder}' where key = $1", [custom]))).rejects.toThrow(/row-level security/);
      await expect(as((c) => c.query("insert into roles (key, name, full_access, created_by) values ('custom_evil','Evil',true,$1)", [adminA.userId]))).rejects.toThrow(/Super Admin/);
      await expect(as((c) => c.query("insert into user_permission_overrides (user_id, module, action, effect, created_by) values ($1,'finance','view','grant',$1)", [adminA.userId]))).rejects.toThrow(/row-level security/);
      await expect(as((c) => c.query("insert into user_permission_overrides (user_id, module, action, effect, created_by) values ($1,'finance','view','grant',$2)", [lo.userId, adminA.userId]))).rejects.toThrow(/row-level security/);
      expect((await as((c) => c.query("update portal_users set role = 'super_admin' where id = $1", [adminA.userId]))).rowCount).toBe(0);
      await expect(as((c) => c.query("update portal_users set role = 'super_admin' where id = $1", [lo.userId]))).rejects.toThrow(/Super Admin|row-level security/);
      await expect(as((c) => c.query("update portal_users set role = 'admin' where id = $1", [lo.userId]))).rejects.toThrow(/row-level security/);
      expect((await as((c) => c.query("update portal_users set status = 'suspended' where id = $1", [adminB.userId]))).rowCount).toBe(0);
      expect((await as((c) => c.query("select set_config('app.user_id', $1, true)", [sa.userId]))).rowCount).toBe(1); // documented limit: the DB trusts the app server's identity binding
    });
  });

  it("self-promotion is refused for every profile", async () => {
    for (const c of [lo1, founder, adminA, sa]) {
      const before = await userRow(c.userId);
      expect((await c.send("PATCH", `/api/access/users/${c.userId}`, { version: before.version, role: "super_admin" })).status).toBe(403);
      expect((await c.send("PATCH", `/api/access/users/${c.userId}`, { version: before.version, status: "active", role: "admin" })).status).toBe(403);
      expect((await c.send("POST", `/api/access/users/${c.userId}/overrides`, { module: "finance", action: "view", effect: "grant", reason: "self" })).status).toBe(403);
      expect(await userRow(c.userId)).toEqual(before);
    }
  });
});

describe("Immediate permission revocation", () => {
  it("removing a permission from a profile takes effect on the very next request of an existing session", async () => {
    const lo = await makeLoanOfficer(adminA);
    expect((await lo.client.get("/api/documents")).status).toBe(200);
    expect((await sa.send("POST", "/api/access/profiles/loan_officer/permissions", { module: "documents", action: "view", granted: false })).status).toBe(200);
    try {
      expect((await lo.client.get("/api/documents")).status).toBe(403);
      expect((await lo1.get("/api/documents")).status).toBe(403);
      expect((await asUser(lo.userId, (c) => c.query("select 1 from documents"))).rowCount).toBe(0);
    } finally {
      expect((await sa.send("POST", "/api/access/profiles/loan_officer/permissions", { module: "documents", action: "view", granted: true })).status).toBe(200);
    }
    expect((await lo.client.get("/api/documents")).status).toBe(200);
    const u = await userRow(lo.userId);
    expect((await adminA.send("PATCH", `/api/access/users/${lo.userId}`, { version: u.version, status: "deactivated" })).status).toBe(200);
    expect((await lo.client.get("/api/documents")).status).toBe(401);
  });
});

describe("Last active Super Admin protection", () => {
  it("refuses to deactivate, demote or restrict the only Super Admin — in the application and in the database", async () => {
    const only = await userRow(sa.userId);
    expect((await row<{ n: number }>("select active_full_access_users(null) as n")).n).toBe(1);
    await expect(admin.query("update portal_users set status = 'deactivated' where id = $1", [sa.userId])).rejects.toThrow(/last active Super Admin/);
    await expect(admin.query("update portal_users set role = 'admin' where id = $1", [sa.userId])).rejects.toThrow(/last active Super Admin/);
    await expect(admin.query("update roles set is_active = false where key = 'super_admin'")).rejects.toThrow(/last full-access profile/);
    await expect(admin.query("update roles set full_access = false where key = 'super_admin'")).rejects.toThrow(/last full-access profile/);
    expect((await sa.send("PATCH", `/api/access/users/${sa.userId}`, { version: only.version, status: "deactivated" })).status).toBe(403);
    expect(await userRow(sa.userId)).toEqual(only);
  });
  it("allows the change once a second Super Admin exists, and protects whoever is then the last one", async () => {
    // Super Admin promotes Admin B (only a Super Admin can).
    let b = await userRow(adminB.userId);
    expect((await sa.send("PATCH", `/api/access/users/${adminB.userId}`, { version: b.version, role: "super_admin" })).status).toBe(200);
    try {
      const first = await userRow(sa.userId);
      expect((await adminB.send("PATCH", `/api/access/users/${sa.userId}`, { version: first.version, status: "suspended" })).status).toBe(200);
      expect((await sa.get("/api/auth/session")).status).toBe(401);
      // Admin B is now the last active Super Admin and cannot be removed by any route.
      await expect(admin.query("update portal_users set status = 'deactivated' where id = $1", [adminB.userId])).rejects.toThrow(/last active Super Admin/);
      expect((await adminA.send("PATCH", `/api/access/users/${adminB.userId}`, { version: (await userRow(adminB.userId)).version, status: "suspended" })).status).toBe(403);
      expect((await adminB.send("PATCH", `/api/access/users/${sa.userId}`, { version: first.version + 1, status: "active" })).status).toBe(200);
    } finally {
      await admin.query("update portal_users set status = 'active' where id = $1", [sa.userId]);
      sa = await login("superadmin");
      b = await userRow(adminB.userId);
      expect((await sa.send("PATCH", `/api/access/users/${adminB.userId}`, { version: b.version, role: "admin" })).status).toBe(200);
    }
    expect((await userRow(adminB.userId)).role).toBe("admin");
    expect((await adminB.get("/api/r/compensation_records")).status).toBe(403); // demotion effective immediately
  });
});

describe("Audit of security profile and permission changes", () => {
  it("recorded every kind of change made above, with the acting account", async () => {
    const rows = (await admin.query("select action, actor_label from audit_log where entity_type in ('role','portal_user') and action like any (array['profile.%','access.%'])")).rows;
    const actions = new Set(rows.map((r) => r.action));
    for (const a of ["profile.created", "profile.updated", "profile.permission_granted", "profile.permission_revoked", "access.account_created", "access.profile_assigned", "access.status_changed", "access.override_grant", "access.override_deny", "access.override_removed"]) {
      expect(actions.has(a), a).toBe(true);
    }
    expect(rows.every((r) => typeof r.actor_label === "string" && r.actor_label.includes("@"))).toBe(true);
    const denied = await row<{ n: number }>("select count(*)::int as n from audit_log where action = 'access.denied' and actor_user_id = any($1)", [[lo1.userId, adminA.userId, founder.userId]]);
    expect(denied.n).toBeGreaterThan(0);
    // employee-facing history for an administered account
    const anyLo = await userId("mlo");
    expect((await sa.get(`/api/access/users/${anyLo}`)).data.history).toBeInstanceOf(Array);
  });
});
