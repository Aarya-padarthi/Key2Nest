import { describe, expect, it, beforeAll } from "vitest";
import { admin, login, row, unique, type Client } from "./helpers";

let hr: Client, ops: Client, emp: Client, superAdmin: Client, founder: Client, mlo: Client;
beforeAll(async () => {
  [hr, ops, emp, superAdmin, founder, mlo] = await Promise.all(["hradmin", "opsadmin", "mlo2", "superadmin", "founder", "mlo"].map(login));
});
const folder = async (path: string) => (await row<{ id: string }>("select id from folders where path = $1", [path])).id;
const text = (s: string, type = "text/plain") => new Blob([s], { type });

describe("AC13 — wiki drafts and the approval workflow", () => {
  const draftSlug = "draft-lender-submission-checklist";
  it("never exposes draft or in-review content to ordinary employees", async () => {
    const list = (await emp.get("/api/wiki")).data as { status: string }[];
    expect(list.length).toBeGreaterThan(0);
    expect(list.every((a) => a.status === "published")).toBe(true);
    expect((await emp.get("/api/wiki?manage=1")).data.every((a: any) => a.status === "published")).toBe(true);
    expect((await emp.get(`/api/wiki/${draftSlug}`)).status).toBe(404);
    const page = await (await emp.raw(`/wiki/${draftSlug}`)).text();
    expect(page).toContain("Not found");
    expect(page).not.toContain("DRAFT-ONLY-MARKER");
    expect(page).not.toContain("Lender submission checklist");
    expect((await emp.get("/api/search?q=DRAFT-ONLY-MARKER")).data).toEqual([]);
    expect((await emp.get("/api/search?q=Lender submission")).data).toEqual([]);
    expect(await (await emp.raw("/wiki")).text()).not.toContain("Lender submission checklist");
    expect((await ops.get(`/api/wiki/${draftSlug}`)).status).toBe(200); // editors can
    expect((await ops.get("/api/search?q=DRAFT-ONLY-MARKER")).data).toHaveLength(1);
  });
  it("takes an article from draft through approval, with separation of duties and version history", async () => {
    const title = `Test procedure ${unique()}`;
    expect((await emp.send("POST", "/api/wiki", { title, category: "Policies and procedures", body: "x" })).status).toBe(403);
    const created = await ops.send("POST", "/api/wiki", { title, category: "Policies and procedures", tags: ["Testing"], body: "# Heading\n\nBody <script>alert(1)</script>" });
    // Unclassified content cannot be submitted or published.
    expect((await ops.send("POST", `/api/wiki/${created.data.id}/action`, { action: "submit", version: 1 })).status).toBe(409);
    expect((await ops.send("PATCH", `/api/wiki/${created.data.id}`, { version: 1, audience: "general" })).status).toBe(200);
    expect(created.status).toBe(200);
    const { id, slug } = created.data;
    expect((await ops.send("POST", "/api/wiki", { title, category: "Policies and procedures", body: "dup" })).status).toBe(409);
    expect((await emp.get(`/api/wiki/${slug}`)).status).toBe(404);
    expect((await ops.send("POST", `/api/wiki/${id}/action`, { action: "approve", version: 2 })).status).toBe(403); // no approve permission
    expect((await ops.send("POST", `/api/wiki/${id}/action`, { action: "submit", version: 2 })).status).toBe(200);
    expect((await emp.get(`/api/wiki/${slug}`)).status).toBe(404); // still not published
    expect((await founder.send("POST", `/api/wiki/${id}/action`, { action: "approve", version: 2 })).status).toBe(409); // stale version
    expect((await founder.send("POST", `/api/wiki/${id}/action`, { action: "approve", version: 3 })).status).toBe(200);
    const pub = await emp.get(`/api/wiki/${slug}`);
    expect(pub.data.status).toBe("published");
    const html = await (await emp.raw(`/wiki/${slug}`)).text();
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;"); // stored markup is escaped, never executed
    expect(html).not.toContain("<script>alert(1)</script>");
    // editing published content sends it back for approval and hides it from readers again
    expect((await ops.send("PATCH", `/api/wiki/${id}`, { version: 4, body: "# Heading\n\nRevised", note: "fix" })).data.status).toBe("draft");
    expect((await emp.get(`/api/wiki/${slug}`)).status).toBe(404);
    const versions = (await admin.query("select version_no, status from wiki_versions where article_id = $1 order by version_no", [id])).rows;
    expect(versions.map((v) => v.status)).toEqual(["draft", "draft", "in_review", "published", "draft"]);
  });
  it("blocks self-approval when the submitter is also an approver", async () => {
    const created = await superAdmin.send("POST", "/api/wiki", { title: `Self approve ${unique()}`, category: "Licensing and compliance", body: "x", audience: "general" });
    await superAdmin.send("POST", `/api/wiki/${created.data.id}/action`, { action: "submit", version: 1 });
    const self = await superAdmin.send("POST", `/api/wiki/${created.data.id}/action`, { action: "approve", version: 2 }); // even a Super Admin needs a second person
    expect(self.status).toBe(403);
    expect((await founder.send("POST", `/api/wiki/${created.data.id}/action`, { action: "approve", version: 2 })).status).toBe(200);
  });
  it("accepts correction requests from readers and lets editors resolve them", async () => {
    const a = await row<{ id: string }>("select id from wiki_articles where slug = 'welcome-to-the-k2n-wiki'");
    const fb = await emp.send("POST", `/api/wiki/${a.id}/feedback`, { body: "The second paragraph is out of date." });
    expect(fb.status).toBe(200);
    expect((await emp.send("PATCH", `/api/wiki/feedback/${fb.data.id}`, { status: "resolved" })).status).toBe(403);
    expect((await ops.send("PATCH", `/api/wiki/feedback/${fb.data.id}`, { status: "resolved" })).status).toBe(200);
  });
});

describe("AC14 — search respects record and document permissions", () => {
  const titles = async (c: Client, q: string) => ((await c.get(`/api/search?q=${encodeURIComponent(q)}`)).data as { title: string; type: string }[]).map((h) => `${h.type}:${h.title}`);
  it("returns restricted documents only to permitted roles", async () => {
    expect(await titles(superAdmin, "Compensation Summary")).toContain("Document:Synthetic Compensation Summary");
    for (const c of [emp, mlo, ops, hr, founder]) expect(await titles(c, "Compensation Summary")).toEqual([]);
    expect(await titles(superAdmin, "Signed Offer Letter")).toContain("Document:Synthetic Signed Offer Letter");
    for (const c of [emp, mlo, ops, hr, founder]) expect(await titles(c, "Signed Offer Letter")).toEqual([]);
    expect(await titles(emp, "Handbook")).toContain("Document:Synthetic Employee Handbook Placeholder");
  });
  it("returns leads, loans and tasks only to the people who can open them", async () => {
    expect((await titles(mlo, "Synthetic Lead 005")).length).toBe(1);
    const mlo2 = await login("mlo2");
    expect(await titles(mlo2, "Synthetic Lead 005")).toEqual([]);
    expect((await titles(emp, "Synthetic Lead")).every((t) => t.startsWith("Lead:"))).toBe(true); // LO 2 finds only their own leads
    expect(await titles(emp, "Synthetic Lead 003")).toEqual([]); // LO 1's lead
    expect(await titles(ops, "Synthetic Lead")).toEqual([]); // Admins have no mortgage access
    expect((await titles(founder, "Synthetic Lead 003")).length).toBe(1);
    expect(await titles(emp, "Confirm department list")).toEqual([]);
    expect(await titles(ops, "Confirm department list")).toContain("Task:Confirm department list for the portal");
    expect(await titles(emp, "in review: synthetic policy")).toEqual([]); // unpublished announcement
  });
  it("shows department announcements only to that department", async () => {
    const sales = (await mlo.get("/api/announcements")).data.map((a: any) => a.title);
    expect(sales).toContain("Sales team: synthetic pipeline review reminder");
    expect(sales).not.toContain("Draft: synthetic office update");
    // A Finance-department announcement is invisible to the Sales Loan Officers: feed, search and direct link.
    const title = `Finance only ${unique()}`;
    const d = await ops.send("POST", "/api/announcements", { title, body: "Synthetic", audience: "department", audience_department: "Finance" });
    await ops.send("POST", `/api/announcements/${d.data.id}/action`, { action: "submit", version: 1 });
    expect((await founder.send("POST", `/api/announcements/${d.data.id}/action`, { action: "approve", version: 2 })).data.status).toBe("published");
    for (const lo of [mlo, emp]) {
      expect((await lo.get("/api/announcements")).data.map((a: any) => a.title)).not.toContain(title);
      expect(await titles(lo, title)).toEqual([]);
      expect((await lo.get(`/api/announcements/${d.data.id}`)).status).toBe(404);
    }
  });
});

describe("AC15 / AC16 — document upload, retrieval and access control", () => {
  let docId = "";
  const body = `Synthetic upload ${unique()}\nline two\n`;
  it("uploads a synthetic document and returns exactly the same bytes", async () => {
    const res = await hr.upload("/api/documents", { folder_id: await folder("05_Business_Resources/Policies"), title: `Upload test ${unique()}`, category: "Test", description: "", file: text(body) }, "upload-test.txt");
    expect(res.status).toBe(200);
    docId = res.data.id;
    const file = await hr.raw(`/api/documents/${docId}/file`);
    expect(file.status).toBe(200);
    expect(await file.text()).toBe(body);
    expect(file.headers.get("cache-control")).toContain("no-store");
    expect(file.headers.get("x-content-type-options")).toBe("nosniff");
    expect((await emp.raw(`/api/documents/${docId}/file`)).status).toBe(200); // general folder: readable by staff
    const meta = (await hr.get(`/api/documents/${docId}`)).data;
    expect(meta.doc).toMatchObject({ file_name: "upload-test.txt", current_version: 1, storage_provider: "local_synthetic" });
  });
  it("tracks versions when a document is replaced and keeps earlier versions retrievable", async () => {
    const v = (await hr.get(`/api/documents/${docId}`)).data.doc.version;
    const res = await hr.upload(`/api/documents/${docId}/replace`, { version: String(v), file: text("second version") }, "upload-test-v2.txt");
    expect(res.status).toBe(200);
    expect(await (await hr.raw(`/api/documents/${docId}/file`)).text()).toBe("second version");
    expect(await (await hr.raw(`/api/documents/${docId}/file?v=1`)).text()).toBe(body);
    expect((await hr.upload(`/api/documents/${docId}/replace`, { version: String(v), file: text("stale") })).status).toBe(409);
  });
  it("rejects disallowed file types, mismatched extensions, empty files and duplicate titles", async () => {
    const f = await folder("05_Business_Resources/Policies");
    expect((await hr.upload("/api/documents", { folder_id: f, title: "html", file: text("<script>1</script>", "text/html") }, "x.html")).status).toBe(422);
    expect((await hr.upload("/api/documents", { folder_id: f, title: "exe", file: text("MZ", "application/pdf") }, "x.exe")).status).toBe(422);
    expect((await hr.upload("/api/documents", { folder_id: f, title: "empty", file: text("") }, "x.txt")).status).toBe(422);
    expect((await hr.upload("/api/documents", { folder_id: f, title: "synthetic employee handbook placeholder", file: text("dup") }, "x.txt")).status).toBe(409);
  });
  it("denies documents in restricted folders to users without access, by id, by file and by folder", async () => {
    const personnel = await row<{ id: string; folder_id: string }>("select id, folder_id from documents where title = 'Synthetic Signed Offer Letter'");
    const finance = await row<{ id: string }>("select id from documents where title = 'Synthetic Compensation Summary'");
    for (const c of [emp, mlo, ops, hr, founder]) {
      expect((await c.get(`/api/documents/${personnel.id}`)).status).toBe(404);
      expect((await c.raw(`/api/documents/${personnel.id}/file`)).status).toBe(404);
      expect((await c.raw(`/api/documents/${finance.id}/file?download=1`)).status).toBe(404);
      expect((await c.get(`/api/documents?folder=${personnel.folder_id}`)).data.documents).toEqual([]);
    }
    expect(await (await superAdmin.raw(`/api/documents/${personnel.id}/file`)).text()).toContain("PERSONNEL-RESTRICTED-MARKER");
    expect(await (await superAdmin.raw(`/api/documents/${finance.id}/file`)).text()).toContain("FINANCE-RESTRICTED-MARKER");
  });
  it("denies uploads into folders the user cannot access and to roles without upload rights", async () => {
    const before = (await row<{ n: number }>("select count(*)::int as n from documents")).n;
    expect((await emp.upload("/api/documents", { folder_id: await folder("05_Business_Resources/Policies"), title: "nope", file: text("x") })).status).toBe(403);
    expect((await hr.upload("/api/documents", { folder_id: await folder("03_Finance_and_Accounting/MLO_Compensation"), title: "nope", file: text("x") })).status).toBe(403);
    expect((await row<{ n: number }>("select count(*)::int as n from documents")).n).toBe(before);
  });
  it("archives only through an approved request from a second person", async () => {
    expect((await emp.send("POST", `/api/documents/${docId}/archive-request`, { reason: "no rights" })).status).toBe(403);
    const req = await ops.send("POST", `/api/documents/${docId}/archive-request`, { reason: "superseded" });
    expect(req.status).toBe(200);
    expect((await hr.send("POST", `/api/documents/${docId}/archive-request`, { reason: "again" })).status).toBe(409);
    expect((await hr.send("POST", `/api/archive-requests/${req.data.id}`, { approve: true })).status).toBe(403); // no archive permission
    expect((await ops.send("POST", `/api/archive-requests/${req.data.id}`, { approve: true })).status).toBe(403); // requester cannot approve own request
    expect((await founder.send("POST", `/api/archive-requests/${req.data.id}`, { approve: true })).status).toBe(200);
    expect((await hr.get("/api/documents")).data.documents.some((d: any) => d.id === docId)).toBe(false);
  });
  it("preserves the frozen Shared Drive hierarchy", async () => {
    const frozen = (await admin.query("select path from folders where is_frozen order by path")).rows.map((r) => r.path);
    expect(frozen).toEqual([
      "01_People_and_Onboarding", "01_People_and_Onboarding/Onboarding", "01_People_and_Onboarding/Personnel_Records", "01_People_and_Onboarding/Team_Culture",
      "02_Mortgage_Operations", "02_Mortgage_Operations/Correspondent_Lending", "02_Mortgage_Operations/Loan_Archive",
      "03_Finance_and_Accounting", "03_Finance_and_Accounting/Accounting_Records", "03_Finance_and_Accounting/Fees_and_Pricing", "03_Finance_and_Accounting/MCR_Reconciliation", "03_Finance_and_Accounting/MLO_Compensation", "03_Finance_and_Accounting/Wire_Reconciliation",
      "04_Compliance_and_Licensing", "04_Compliance_and_Licensing/BSA_AML", "04_Compliance_and_Licensing/Lender_Audit_Files", "04_Compliance_and_Licensing/Licensing",
      "05_Business_Resources", "05_Business_Resources/Brand_Assets", "05_Business_Resources/Contacts", "05_Business_Resources/Lender_Reference", "05_Business_Resources/Policies", "05_Business_Resources/Warehouse_Lenders", "05_Business_Resources/Warehouse_Lenders/First_Funding", "05_Business_Resources/Warehouse_Lenders/Primis",
      "06_Management_and_Administration", "06_Management_and_Administration/Security_Sensitive",
    ]);
  });
});

describe("AC17 — integration failures are reported, never disguised as success", () => {
  it("fails the upload honestly when the storage integration is unavailable, and records nothing", async () => {
    const s = await row<{ version: number }>("select version from settings where key = 'documents.storage_provider'");
    expect((await superAdmin.send("PATCH", "/api/admin/settings/documents.storage_provider", { version: s.version, value: "google_drive" })).status).toBe(200);
    try {
      const title = `Drive failure ${unique()}`;
      const res = await hr.upload("/api/documents", { folder_id: await folder("05_Business_Resources/Policies"), title, file: text("x") });
      expect(res.status).toBe(503);
      expect(res.error!.message).toContain("not connected");
      expect(res.data).toBeUndefined();
      expect((await row<{ n: number }>("select count(*)::int as n from documents where title = $1", [title])).n).toBe(0);
    } finally {
      await superAdmin.send("PATCH", "/api/admin/settings/documents.storage_provider", { version: s.version + 1, value: "local_synthetic" });
    }
    expect((await hr.upload("/api/documents", { folder_id: await folder("05_Business_Resources/Policies"), title: `After recovery ${unique()}`, file: text("ok") })).status).toBe(200);
  });
  it("reports a failed notification on publish, keeps it for retry, and reconciles after recovery", async () => {
    const draft = await ops.send("POST", "/api/announcements", { title: `Outage test ${unique()}`, body: "Synthetic", audience: "company" });
    expect(draft.status).toBe(200);
    expect((await emp.get(`/api/announcements/${draft.data.id}`)).status).toBe(404); // drafts are private
    await ops.send("POST", `/api/announcements/${draft.data.id}/action`, { action: "submit", version: 1 });
    expect((await ops.send("POST", `/api/announcements/${draft.data.id}/action`, { action: "approve", version: 2 })).status).toBe(403);
    await superAdmin.send("PATCH", "/api/admin/integrations/notifications_email", { status: "error" });
    const pub = await founder.send("POST", `/api/announcements/${draft.data.id}/action`, { action: "approve", version: 2 });
    expect(pub.status).toBe(200);
    expect(pub.data).toMatchObject({ status: "published", notification: "failed" }); // the publish succeeded; the delivery did not, and says so
    const msg = await row<{ id: string; status: string; attempts: number }>("select id, status, attempts from outbox where source_id = $1", [draft.data.id]);
    expect(msg).toMatchObject({ status: "failed", attempts: 1 });
    expect((await superAdmin.send("POST", `/api/admin/outbox/${msg.id}/retry`)).data).toMatchObject({ ok: false }); // still down
    await superAdmin.send("PATCH", "/api/admin/integrations/notifications_email", { status: "test_adapter" });
    expect((await superAdmin.send("POST", `/api/admin/outbox/${msg.id}/retry`)).data).toMatchObject({ ok: true });
    expect(await row("select status, attempts from outbox where id = $1", [msg.id])).toEqual({ status: "captured", attempts: 3 });
    expect((await superAdmin.send("POST", `/api/admin/outbox/${msg.id}/retry`)).data).toMatchObject({ ok: true }); // idempotent
    expect((await row<{ attempts: number }>("select attempts from outbox where id = $1", [msg.id])).attempts).toBe(3);
    // readers now see it, can acknowledge only when required
    expect((await emp.get(`/api/announcements/${draft.data.id}`)).data.effective_status).toBe("published");
    expect((await emp.send("POST", `/api/announcements/${draft.data.id}/ack`)).status).toBe(422);
    expect((await superAdmin.send("PATCH", "/api/admin/integrations/google_drive", { status: "test_adapter" })).status).toBe(409); // cannot fake a real connection
  });
  it("keeps stored audience and scheduling when an announcement is edited through the simplified form", async () => {
    const d = await ops.send("POST", "/api/announcements", { title: `Dept ${unique()}`, body: "Body", audience: "department", audience_department: "Finance", requires_ack: true });
    expect((await ops.send("PATCH", `/api/announcements/${d.data.id}`, { version: 1, title: "Edited title", body: "Edited body", is_important: true })).status).toBe(200);
    expect(await row("select title, audience, audience_department, requires_ack, is_important from announcements where id = $1", [d.data.id]))
      .toEqual({ title: "Edited title", audience: "department", audience_department: "Finance", requires_ack: true, is_important: true });
  });
  it("schedules announcements instead of publishing early, and records acknowledgments once", async () => {
    const future = new Date(Date.now() + 3 * 864e5).toISOString();
    const d = await ops.send("POST", "/api/announcements", { title: `Scheduled ${unique()}`, body: "Later", audience: "company", publish_at: future, requires_ack: true });
    await ops.send("POST", `/api/announcements/${d.data.id}/action`, { action: "submit", version: 1 });
    expect((await founder.send("POST", `/api/announcements/${d.data.id}/action`, { action: "approve", version: 2 })).data.status).toBe("scheduled");
    expect((await emp.get(`/api/announcements/${d.data.id}`)).status).toBe(404);
    await admin.query("update announcements set publish_at = now() - interval '1 minute' where id = $1", [d.data.id]);
    expect((await emp.get(`/api/announcements/${d.data.id}`)).data.effective_status).toBe("published");
    await emp.send("POST", `/api/announcements/${d.data.id}/ack`);
    await emp.send("POST", `/api/announcements/${d.data.id}/ack`);
    expect((await row<{ n: number }>("select count(*)::int as n from announcement_acks where announcement_id = $1", [d.data.id])).n).toBe(1);
  });
});

describe("Tasks, exports and administration", () => {
  it("enforces task dependencies, comments and personal scope", async () => {
    const a = (await ops.send("POST", "/api/tasks", { title: `Dep A ${unique()}`, assignee_user_id: ops.userId, priority: "normal" })).data.id;
    const b = (await ops.send("POST", "/api/tasks", { title: `Dep B ${unique()}`, assignee_user_id: ops.userId, priority: "high", depends_on: [a] })).data.id;
    expect((await ops.send("PATCH", `/api/tasks/${b}`, { version: 1, status: "done" })).status).toBe(409);
    expect((await ops.send("PATCH", `/api/tasks/${a}`, { version: 1, depends_on: [b] })).status).toBe(422); // loop
    expect((await ops.send("PATCH", `/api/tasks/${a}`, { version: 1, status: "done", completion_evidence: "done" })).status).toBe(200);
    expect((await ops.send("PATCH", `/api/tasks/${b}`, { version: 1, status: "done" })).status).toBe(200);
    expect((await ops.send("POST", `/api/tasks/${b}/comments`, { body: "Closing note" })).status).toBe(200);
    expect((await emp.send("POST", `/api/tasks/${b}/comments`, { body: "intruder" })).status).toBeGreaterThanOrEqual(403);
    const mine = await emp.send("POST", "/api/tasks", { title: `Mine ${unique()}`, assignee_user_id: ops.userId, priority: "low" });
    expect((await row<{ assignee_user_id: string }>("select assignee_user_id from tasks where id = $1", [mine.data.id])).assignee_user_id).toBe(emp.userId); // cannot assign to others
    expect((await emp.get("/api/tasks?scope=all")).data.every((t: any) => t.assignee_user_id === emp.userId || t.assignee_role === "loan_officer")).toBe(true);
    expect((await ops.get(`/api/tasks/${b}`)).data.history.length).toBeGreaterThan(0);
  });
  it("exports only for permitted roles, neutralises spreadsheet formulas and audits the export", async () => {
    const e = await hr.send("POST", "/api/employees", { first_name: "=HYPERLINK(1)", last_name: `Csv-${unique()}`, work_email: `csv.${unique()}@key2nesthomeloans.com`, designation: "D", department: "Sales", record_group: "loan_officer" });
    expect(e.status).toBe(200);
    const res = await hr.raw("/api/export/employees");
    expect(res.headers.get("content-type")).toContain("text/csv");
    const csv = await res.text();
    expect(csv).toContain("'=HYPERLINK(1)");
    expect(csv).not.toContain("personal_email");
    const header = csv.split("\r\n")[0];
    expect(header).toContain("employee_type");
    for (const hidden of ["job_category", "manager"]) expect(header, hidden).not.toContain(hidden);
    expect((await row<{ n: number }>("select count(*)::int as n from audit_log where action = 'export' and actor_user_id = $1", [hr.userId])).n).toBeGreaterThan(0);
    expect(csv).not.toContain("Sample-Founder"); // an Admin's export contains only records inside their scope
    for (const c of [founder, emp]) expect((await c.get("/api/export/employees")).status).toBe(403);
  });
  it("validates configuration changes and keeps at least one super administrator", async () => {
    const s = await row<{ version: number }>("select version from settings where key = 'session.idle_minutes'");
    expect((await superAdmin.send("PATCH", "/api/admin/settings/session.idle_minutes", { version: s.version, value: 0 })).status).toBe(422);
    expect((await superAdmin.send("PATCH", "/api/admin/settings/unknown.key", { version: 1, value: 1 })).status).toBe(404);
    const sa = await row<{ id: string; version: number }>("select id, version from portal_users where role = 'super_admin'");
    expect((await ops.send("PATCH", `/api/access/users/${sa.id}`, { version: sa.version, status: "deactivated" })).status).toBe(403);
    expect((await ops.send("PATCH", "/api/admin/settings/session.idle_minutes", { version: s.version, value: 60 })).status).toBe(403);
  });
  it("lets workflow managers configure stages and rejects unknown dependencies", async () => {
    const tpl = await hr.send("POST", "/api/admin/workflows", { name: `Test workflow ${unique()}`, kind: "onboarding", applies_to: [], is_active: false });
    expect(tpl.status).toBe(200);
    for (const c of [founder, emp]) expect((await c.send("POST", "/api/admin/workflows", { name: "x", kind: "onboarding" })).status).toBe(403);
    const s1 = await hr.send("POST", `/api/admin/workflows/${tpl.data.id}/stages`, { stage_key: "first", name: "First", owner_role: "admin" });
    expect(s1.status).toBe(200);
    expect((await hr.send("POST", `/api/admin/workflows/${tpl.data.id}/stages`, { stage_key: "second", name: "Second", owner_role: "admin", depends_on: ["missing"] })).status).toBe(422);
    expect((await hr.send("POST", `/api/admin/workflows/${tpl.data.id}/stages`, { stage_key: "first", name: "Again", owner_role: "admin" })).status).toBe(409);
    expect((await hr.send("PATCH", `/api/admin/workflows/${tpl.data.id}/stages/${s1.data.id}`, { version: 1, name: "First (edited)", owner_role: "admin", due_offset_days: 5 })).status).toBe(200);
    expect(await row("select stage_key, name, due_offset_days from workflow_template_stages where id = $1", [s1.data.id])).toEqual({ stage_key: "first", name: "First (edited)", due_offset_days: 5 });
  });
});
