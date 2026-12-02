// Loads the SYNTHETIC development dataset. Every person, licence, loan and amount is fictional.
// Refuses to run against anything but a local database.
import { need } from "./env.mjs";
import pg from "pg";
import { mkdirSync, writeFileSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { join, resolve } from "node:path";

const url = need("DATABASE_ADMIN_URL");
if (!["localhost", "127.0.0.1", "::1"].includes(new URL(url).hostname) || process.env.NODE_ENV === "production") {
  console.error("Refusing to seed: synthetic data may only be loaded into a local development database.");
  process.exit(1);
}
const db = new pg.Client({ connectionString: url });
await db.connect();
const one = async (sql, p = []) => (await db.query(sql, p)).rows[0];
const DOMAIN = "key2nesthomeloans.com";

try {
  await db.query("begin");
  if ((await one("select count(*)::int as n from employees")).n > 0) throw new Error("Database already contains employees. Use `npm run db:reset` to rebuild it.");

  // ── People ──
  // Approved security profiles: Super Admin, Partner / Founder, Admin (two accounts), Loan Officer (two accounts).
  // The remaining accounts keep an inactive legacy profile and stay pending: they have no access until
  // an administrator assigns an approved profile.
  const PROFILE = { founder: "founder", super_admin: "super_admin", ops_admin: "admin", hr_admin: "admin", mlo: "loan_officer", mlo2: "loan_officer" };
  const GROUP = { management: "founder", mlo: "loan_officer", administration: "admin" };
  const people = [
    ["founder", "Avery", "Sample-Founder", "Managing Partner", "Management", "management", null],
    ["super_admin", "Blake", "Sample-Admin", "Portal Administrator", "Administration", "administration", "founder"],
    ["it_admin", "Casey", "Sample-IT", "IT Administrator", "IT", "it", "super_admin"],
    ["ops_admin", "Devon", "Sample-Ops", "Operations Administrator", "Administration", "administration", "founder"],
    ["hr_admin", "Emery", "Sample-HR", "HR & Onboarding Administrator", "Administration", "administration", "founder"],
    ["compliance_admin", "Finley", "Sample-Compliance", "Compliance Administrator", "Compliance", "compliance", "founder"],
    ["finance_admin", "Gray", "Sample-Finance", "Finance Administrator", "Finance", "finance", "founder"],
    ["mlo", "Harper", "Sample-MLO", "Mortgage Loan Originator", "Sales", "mlo", "ops_admin"],
    ["mlo2", "Indigo", "Sample-MLO", "Mortgage Loan Originator", "Sales", "mlo", "ops_admin"],
    ["processor", "Jordan", "Sample-Processor", "Loan Processor", "Processing", "processor", "ops_admin"],
    ["employee", "Kai", "Sample-Employee", "Administrative Assistant", "Administration", "other", "ops_admin"],
    ["read_only", "Lane", "Sample-ReadOnly", "External Auditor (read-only)", "Compliance", "other", "compliance_admin"],
  ];
  const emp = {}, usr = {};
  const personnelRoot = (await one("select id, path from folders where path = '01_People_and_Onboarding/Personnel_Records'"));
  for (const [key, first, last, title, dept, cat, mgr] of people) {
    const mail = `synthetic.${key.replace("_", "")}@${DOMAIN}`;
    const e = await one(
      `insert into employees (first_name, last_name, work_email, work_phone, designation, department, job_category, manager_id, joining_date, employment_status, nmls_id, responsibilities, record_group)
       values ($1,$2,$3,$4,$5,$6,$7,$8, current_date - 200, 'active', $9, 'Synthetic record for development and testing.', $10) returning id, employee_code`,
      [first, last, mail, key === "employee" ? null : "555-0100", title, dept, cat, mgr ? emp[mgr].id : null, cat === "mlo" ? String(9000000 + Object.keys(emp).length) : null, GROUP[cat] ?? "staff"]);
    emp[key] = e;
    await db.query("insert into personnel_records (employee_id, personal_email, emergency_contact) values ($1,$2,$3)", [e.id, `${first.toLowerCase()}@example.invalid`, "Synthetic contact — 555-0199"]);
    const f = await one("insert into folders (parent_id, name, path, access_module) values ($1,$2,$3,'personnel') returning id", [personnelRoot.id, e.employee_code, `${personnelRoot.path}/${e.employee_code}`]);
    await db.query("update employees set personnel_folder_id = $2 where id = $1", [e.id, f.id]);
    usr[key] = (await one("insert into portal_users (employee_id, email, display_name, role, status) values ($1,$2,$3,$4,$5) returning id",
      [e.id, mail, `${first} ${last}`, PROFILE[key] ?? key, PROFILE[key] ? "active" : "pending"])).id;
  }
  // Accounts that must be refused: a suspended user and a company account that was never approved.
  const sus = await one(`insert into employees (first_name, last_name, work_email, designation, department, job_category, employment_status) values ('Morgan','Sample-Suspended',$1,'Former Contractor','Administration','other','on_leave') returning id`, [`synthetic.suspended@${DOMAIN}`]);
  await db.query("insert into personnel_records (employee_id) values ($1)", [sus.id]);
  await db.query("insert into portal_users (employee_id, email, display_name, role, status) values ($1,$2,'Morgan Sample-Suspended','employee','suspended')", [sus.id, `synthetic.suspended@${DOMAIN}`]);
  await db.query("insert into portal_users (email, display_name, role, status) values ($1,'Noel Sample-Pending','employee','pending')", [`synthetic.pending@${DOMAIN}`]);

  // ── Workflow templates (PLACEHOLDERS — the real SOP must be confirmed) ──
  const tpl = async (kind, name, applies, stages) => {
    // Applicability is by Employee Type. Nothing is assigned to Partners / Founders or Admins until confirmed.
    const types = [...new Set(applies.map((c) => (c === "mlo" ? "loan_officer" : c === "management" || c === "administration" ? null : "staff")).filter(Boolean))].sort();
    const t = await one("insert into workflow_templates (kind, name, applies_to, applies_to_types) values ($1,$2,$3,$4) returning id", [kind, name, applies, types]);
    let sort = 10;
    for (const [key, sname, owner, deps, due, docs, criteria] of stages) {
      await db.query(
        `insert into workflow_template_stages (template_id, stage_key, name, description, owner_role, sort, depends_on, due_offset_days, required_documents, completion_criteria)
         values ($1,$2,$3,'Placeholder stage — pending confirmation of the Key2Nest SOP.',$4,$5,$6,$7,$8,$9)`,
        [t.id, key, sname, owner, sort, deps, due, docs, criteria]);
      sort += 10;
    }
    return t.id;
  };
  const mloTpl = await tpl("onboarding", "MLO Onboarding (placeholder)", ["mlo"], [
    ["documents", "Collect signed onboarding documents", "admin", [], 3, ["Signed offer letter", "Signed handbook acknowledgment"], "All required documents received and filed."],
    ["accounts", "Create company accounts and system access", "admin", [], 3, [], "Company account created and access recorded on the employee profile."],
    ["licensing", "Verify NMLS record and request sponsorship", "admin", ["documents"], 10, [], "Sponsorship status recorded for each applicable state."],
    ["training", "Assign required training", "admin", ["accounts"], 10, [], "Required training assigned and recorded."],
    ["orientation", "Orientation and tools walkthrough", "admin", ["accounts"], 7, [], "Orientation completed."],
    ["signoff", "Onboarding sign-off", "admin", ["licensing", "training", "orientation"], 14, [], "All earlier stages complete."],
  ]);
  await tpl("onboarding", "General Staff Onboarding (placeholder)", ["processor", "administration", "finance", "compliance", "it", "other"], [
    ["documents", "Collect signed onboarding documents", "admin", [], 3, ["Signed offer letter"], "All required documents received and filed."],
    ["accounts", "Create company accounts and system access", "admin", [], 3, [], "Company account created."],
    ["orientation", "Orientation and tools walkthrough", "admin", ["accounts"], 7, [], "Orientation completed."],
    ["signoff", "Onboarding sign-off", "admin", ["documents", "orientation"], 10, [], "All earlier stages complete."],
  ]);
  await tpl("offboarding", "Employee Offboarding (placeholder)", ["management", "mlo", "processor", "administration", "finance", "compliance", "it", "other"], [
    ["revoke_access", "Revoke system and lender access", "admin", [], 1, [], "All recorded system access marked revoked."],
    ["return_assets", "Recover company devices", "admin", [], 5, [], "Assigned devices returned or accounted for."],
    ["final_hr", "Final HR close-out", "admin", ["revoke_access", "return_assets"], 7, [], "Personnel file closed."],
  ]);
  await db.query("insert into training_requirements (name, applies_to, applies_to_types) values ('BSA/AML Training', '{mlo,processor}', '{loan_officer,staff}')");

  // A new MLO mid-onboarding, built the same way the application builds it.
  const newbie = await one(
    `insert into employees (first_name, last_name, work_email, designation, department, job_category, manager_id, joining_date, employment_status, nmls_id, record_group)
     values ('Parker','Sample-NewMLO',$1,'Mortgage Loan Originator','Sales','mlo',$2, current_date + 7,'pending_start','9000099','loan_officer') returning id, employee_code`,
    [`synthetic.newmlo@${DOMAIN}`, emp.ops_admin.id]);
  await db.query("insert into personnel_records (employee_id) values ($1)", [newbie.id]);
  const nf = await one("insert into folders (parent_id, name, path, access_module) values ($1,$2,$3,'personnel') returning id", [personnelRoot.id, newbie.employee_code, `${personnelRoot.path}/${newbie.employee_code}`]);
  await db.query("update employees set personnel_folder_id = $2 where id = $1", [newbie.id, nf.id]);
  const inst = await one("insert into onboarding_instances (employee_id, template_id, kind) values ($1,$2,'onboarding') returning id", [newbie.id, mloTpl]);
  const stages = (await db.query(
    `insert into onboarding_stages (instance_id, employee_id, stage_key, name, description, owner_role, sort, depends_on, required_documents, completion_criteria, due_date, status)
     select $1, $2, stage_key, name, description, owner_role, sort, depends_on, required_documents, completion_criteria, current_date + 7 + due_offset_days,
       case when depends_on = '{}' then 'ready' else 'blocked' end
     from workflow_template_stages where template_id = $3 returning id, name, owner_role, status, due_date`, [inst.id, newbie.id, mloTpl])).rows;
  for (const s of stages.filter((x) => x.status === "ready")) {
    await db.query(
      `insert into tasks (title, description, assignee_role, module, source_type, source_id, related_employee_id, due_date, created_by)
       values ($1,'Generated automatically from the onboarding workflow.',$2,'onboarding','onboarding_stage',$3,$4,$5,$6)`,
      [`Onboarding: ${s.name} — Parker Sample-NewMLO (${newbie.employee_code})`, s.owner_role, s.id, newbie.id, s.due_date, usr.hr_admin]);
  }
  await db.query("insert into training_records (employee_id, name, status) values ($1,'BSA/AML Training','required')", [newbie.id]);
  for (const k of ["mlo", "mlo2", "processor"]) await db.query("insert into training_records (employee_id, name, status, completed_on, expires_on) values ($1,'BSA/AML Training','completed', current_date - 100, current_date + 265)", [emp[k].id]);

  // ── Compliance (synthetic licence numbers; no real approvals implied) ──
  await db.query(`insert into company_licences (state, licence_type, licence_number, status, issued_on, renewal_due_on, owner_user_id) values
    ('TX','Synthetic Mortgage Company Licence','SYN-TX-0001','active', current_date - 300, current_date + 45, $1),
    ('FL','Synthetic Mortgage Broker Licence','SYN-FL-0002','active', current_date - 200, current_date + 210, $1),
    ('GA','Synthetic Mortgage Broker Licence',null,'pending', null, null, null)`, [usr.hr_admin]);
  await db.query(`insert into mlo_licences (employee_id, state, licence_number, status, sponsorship_status, issued_on, renewal_due_on) values
    ($1,'TX','SYN-MLO-1001','active','approved', current_date - 250, current_date + 30),
    ($1,'FL','SYN-MLO-1002','active','approved', current_date - 150, current_date + 200),
    ($2,'TX','SYN-MLO-2001','active','approved', current_date - 220, current_date + 150),
    ($3,'TX',null,'pending','requested', null, null)`, [emp.mlo.id, emp.mlo2.id, newbie.id]);
  await db.query("insert into compliance_exceptions (title, description, severity, status, owner_user_id, due_on) values ('Synthetic example: quarterly licence review not yet recorded','Example exception for testing.','medium','open',$1, current_date + 14)", [usr.hr_admin]);

  // ── Mortgage operations (no borrower information — labels only) ──
  const lender = async (n, c) => (await one("insert into lenders (name, channel) values ($1,$2) returning id", [n, c])).id;
  const l1 = await lender("Synthetic Wholesale Lender A", "wholesale"), l2 = await lender("Synthetic Correspondent Lender B", "correspondent");
  const lead = async (label, status, mlo) => (await one("insert into leads (contact_label, source, status, assigned_mlo_id) values ($1,'Synthetic referral',$2,$3) returning id", [label, status, mlo])).id;
  const ld1 = await lead("Synthetic Lead 001", "converted", emp.mlo.id), ld2 = await lead("Synthetic Lead 002", "converted", emp.mlo2.id);
  await lead("Synthetic Lead 003", "qualified", emp.mlo.id); await lead("Synthetic Lead 004", "new", emp.mlo2.id); await lead("Synthetic Lead 005", "contacted", emp.mlo.id);
  const loan1 = (await one("insert into loans (lead_id, assigned_mlo_id, processor_id, lender_id, channel, milestone, funding_status) values ($1,$2,$3,$4,'wholesale','Processing','not_funded') returning id", [ld1, emp.mlo.id, emp.processor.id, l1])).id;
  await db.query("insert into loans (lead_id, assigned_mlo_id, processor_id, lender_id, channel, milestone, funding_status) values ($1,$2,null,$3,'correspondent','Funded','funded')", [ld2, emp.mlo2.id, l2]);

  // ── Finance (synthetic amounts entered manually; nothing is calculated) ──
  await db.query(`insert into compensation_records (employee_id, loan_id, record_type, period, amount_cents, payment_status, notes) values
    ($1,$3,'mlo_compensation', to_char(current_date,'YYYY-MM'), 125000,'pending','Synthetic amount'),
    ($2,null,'incentive', to_char(current_date,'YYYY-MM'), 50000,'approved','Synthetic amount'),
    ($4,$3,'processing_fee', to_char(current_date,'YYYY-MM'), 39500,'paid','Synthetic amount')`, [emp.mlo.id, emp.mlo2.id, loan1, emp.processor.id]);
  await db.query(`insert into reconciliation_items (recon_type, period, status, notes) values ('wire', to_char(current_date,'YYYY-MM'),'open','Synthetic item'), ('mcr', to_char(current_date,'YYYY') || '-Q3','reconciled','Synthetic item')`);

  // ── Security administration records ──
  await db.query(`insert into devices (asset_tag, device_type, platform, assigned_employee_id, status, management_status) values
    ('SYN-LT-001','laptop','macOS',$1,'in_use','not_verified'), ('SYN-LT-002','laptop','Windows',$2,'in_use','not_verified'), ('SYN-PH-001','phone','iOS',$1,'in_use','not_verified')`, [emp.mlo.id, emp.processor.id]);
  await db.query("insert into security_exceptions (title, description, severity, status, owner_user_id, review_on) values ('Synthetic example: device management enrolment not verified','Example for testing.','medium','open',$1, current_date + 30)", [usr.super_admin]);
  await db.query("insert into employee_system_access (employee_id, system_name, access_type, status, granted_on) values ($1,'ARIVE (synthetic record)','system','granted', current_date - 190), ($1,'Synthetic Wholesale Lender A portal','lender','granted', current_date - 180)", [emp.mlo.id]);

  // ── Wiki ──
  const art = async (title, category, tags, status, body, owner, audience = "general") => {
    const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    const a = await one(
      `insert into wiki_articles (slug, title, category, tags, summary, body, status, owner_id, submitted_by, approved_by, published_at, last_reviewed_on, next_review_on, audience)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) returning id`,
      [slug, title, category, tags, "Synthetic placeholder article for development.", body, status, owner,
        status === "draft" ? null : owner, status === "published" ? usr.founder : null, status === "published" ? new Date() : null,
        status === "published" ? new Date() : null, status === "published" ? new Date(Date.now() + 180 * 864e5) : null, audience]);
    await db.query("insert into wiki_versions (article_id, version_no, title, body, status, edited_by, note) values ($1,1,$2,$3,$4,$5,'Seeded')", [a.id, title, body, status, owner]);
    return a.id;
  };
  const filler = (t) => `# ${t}\n\nThis is **synthetic placeholder content** used to demonstrate the knowledge hub. It is not Key2Nest policy.\n\n## How to use this page\n\n- Replace this text with the approved content.\n- Set an owner and a next review date.\n- Submit the article for approval.\n`;
  await art("Welcome to the K2N Wiki", "Company information", ["getting-started"], "published", filler("Welcome to the K2N Wiki"), usr.ops_admin);
  await art("How to request system access", "Google Workspace", ["access", "getting-started"], "published", filler("How to request system access"), usr.super_admin);
  await art("MLO onboarding overview", "MLO onboarding", ["onboarding"], "published", filler("MLO onboarding overview"), usr.hr_admin);
  await art("Reporting a security concern", "Cybersecurity", ["security"], "published", filler("Reporting a security concern"), usr.super_admin);
  await art("How do I get help with the portal", "Frequently asked questions", ["help", "getting-started"], "published", filler("How do I get help with the portal"), usr.ops_admin);
  await art("Management guidance placeholder", "Company information", ["management"], "published", filler("Management guidance placeholder") + "\nMANAGEMENT-ONLY-MARKER: synthetic management-audience content.\n", usr.founder, "management");
  await art("Draft: Lender submission checklist", "Lender resources", ["lenders"], "draft", filler("Lender submission checklist") + "\nDRAFT-ONLY-MARKER: unpublished working notes.\n", usr.ops_admin);
  await art("In review: Licence renewal procedure", "Licensing and compliance", ["licensing"], "in_review", filler("Licence renewal procedure"), usr.hr_admin);

  // ── Announcements ──
  await db.query(`insert into announcements (title, body, audience, is_important, requires_ack, status, published_at, created_by, submitted_by, approved_by) values
    ('Welcome to the Key2Nest Internal Portal','This is a synthetic announcement for development. The portal is your single place for tasks, knowledge and company resources.','company',true,true,'published', now() - interval '2 days',$1,$1,$2)`, [usr.ops_admin, usr.founder]);
  await db.query(`insert into announcements (title, body, audience, audience_department, status, published_at, created_by, submitted_by, approved_by) values
    ('Sales team: synthetic pipeline review reminder','Synthetic department announcement visible only to the Sales department.','department','Sales','published', now() - interval '1 day',$1,$1,$2)`, [usr.ops_admin, usr.founder]);
  await db.query(`insert into announcements (title, body, audience, status, created_by) values ('Draft: synthetic office update','Unpublished draft.','company','draft',$1)`, [usr.ops_admin]);
  await db.query(`insert into announcements (title, body, audience, status, created_by, submitted_by) values ('In review: synthetic policy reminder','Awaiting approval.','company','in_review',$1,$1)`, [usr.hr_admin]);

  // ── Tasks ──
  await db.query(`insert into tasks (title, description, assignee_user_id, priority, due_date, created_by, module) values
    ('Review synthetic pipeline report','Example personal task.',$1,'normal', current_date + 3,$2,'mortgage'),
    ('Confirm department list for the portal','Example task that is past due.',$2,'high', current_date - 6,$3,'admin'),
    ('Read the Welcome wiki article','Example employee task.',$4,'low', current_date + 10,$2,'wiki')`, [usr.mlo, usr.ops_admin, usr.founder, usr.employee]);

  // ── Synthetic documents ──
  const root = resolve(process.env.K2N_STORAGE_DIR || ".data/documents");
  mkdirSync(root, { recursive: true });
  const doc = async (path, title, category, text, by) => {
    const ref = randomUUID(), buf = Buffer.from(text);
    writeFileSync(join(root, ref), buf, { mode: 0o600 });
    const d = await one("insert into documents (folder_id, title, category, description, storage_provider, created_by) values ((select id from folders where path = $1),$2,$3,'Synthetic test document.','local_synthetic',$4) returning id", [path, title, category, by]);
    await db.query("insert into document_versions (document_id, version_no, storage_ref, file_name, mime_type, size_bytes, sha256, uploaded_by) values ($1,1,$2,$3,'text/plain',$4,$5,$6)",
      [d.id, ref, title.toLowerCase().replace(/[^a-z0-9]+/g, "-") + ".txt", buf.length, createHash("sha256").update(buf).digest("hex"), by]);
    return d.id;
  };
  await doc("05_Business_Resources/Policies", "Synthetic Employee Handbook Placeholder", "Policy", "SYNTHETIC DOCUMENT — placeholder for the employee handbook. Not actual Key2Nest content.\n", usr.hr_admin);
  await doc("05_Business_Resources/Lender_Reference", "Synthetic Lender Contact Sheet", "Reference", "SYNTHETIC DOCUMENT — placeholder lender reference.\n", usr.ops_admin);
  await doc("03_Finance_and_Accounting/MLO_Compensation", "Synthetic Compensation Summary", "Finance", "SYNTHETIC DOCUMENT — FINANCE-RESTRICTED-MARKER. Not actual financial data.\n", usr.super_admin);
  await doc("04_Compliance_and_Licensing/Licensing", "Synthetic Licence Certificate TX", "Licence", "SYNTHETIC DOCUMENT — placeholder licence certificate.\n", usr.hr_admin);
  const pd = await doc(`${personnelRoot.path}/${emp.mlo.employee_code}`, "Synthetic Signed Offer Letter", "Onboarding", "SYNTHETIC DOCUMENT — PERSONNEL-RESTRICTED-MARKER. Not an actual personnel record.\n", usr.hr_admin);
  await db.query("insert into document_links (document_id, entity_type, entity_id) values ($1,'employee',$2)", [pd, emp.mlo.id]);

  await db.query("insert into audit_log (actor_label, action, entity_type, summary) values ('seed script','seed','system','Loaded synthetic development dataset')");
  await db.query("commit");
  console.log("Synthetic dataset loaded. Sign-in addresses (development sign-in only):");
  for (const [key] of people) console.log(`  synthetic.${key.replace("_", "")}@${DOMAIN}  ${PROFILE[key] ? "→ " + PROFILE[key] : "(pending, no approved profile — refused)"}`);
  console.log(`  synthetic.suspended@${DOMAIN} (suspended — refused)\n  synthetic.pending@${DOMAIN} (not approved — refused)`);
} catch (e) {
  await db.query("rollback").catch(() => {});
  console.error("Seed failed:", e.message);
  process.exitCode = 1;
} finally {
  await db.end();
}
