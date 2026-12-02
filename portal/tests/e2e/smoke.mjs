// Browser smoke test against a running DEVELOPMENT server (npm run dev) with the synthetic dataset.
// Signs in as every role, opens every page reachable from that role's navigation, exercises the
// main admin flows through the real UI, and checks desktop and mobile layouts.
import { createRequire } from "node:module";
// Playwright is not a project dependency; it is resolved from the machine (npm i -g playwright, or npm i -D playwright).
const { chromium, devices } = createRequire(import.meta.url)("playwright");
import { mkdirSync, writeFileSync } from "node:fs";

const BASE = process.env.K2N_E2E_URL || "http://localhost:3000";
const SHOTS = ".data/screens";
mkdirSync(SHOTS, { recursive: true });
const problems = [];
const note = (m) => { problems.push(m); console.log("  ✗ " + m); };
const ok = (m) => console.log("  ✓ " + m);
// One account per approved security profile, plus a second Admin and a second Loan Officer.
const ROLES = ["superadmin", "founder", "opsadmin", "hradmin", "mlo", "mlo2"];

const browser = await chromium.launch();

async function session(role, opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, ...opts });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => note(`[${role}] page error on ${page.url()}: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !/favicon|Failed to load resource/.test(m.text())) note(`[${role}] console error on ${page.url()}: ${m.text().slice(0, 200)}`); });
  page.on("response", (r) => { if (r.status() >= 500) note(`[${role}] HTTP ${r.status()} ${r.url()}`); });
  await page.goto(BASE + "/login");
  await page.fill("#dev-email", `synthetic.${role}@key2nesthomeloans.com`);
  await page.click("text=Sign in as synthetic user");
  await page.waitForURL(BASE + "/");
  await page.waitForSelector("h1");
  return { ctx, page };
}
async function settled(page) {
  await page.waitForLoadState("networkidle");
  await page.waitForSelector("[aria-busy=true]", { state: "detached" });
}
async function check(page, role, path) {
  await page.goto(BASE + path);
  await settled(page);
  const body = await page.locator("main").innerText();
  if (/could not be loaded|Application error|Internal Server Error/i.test(body)) note(`[${role}] ${path} failed to render`);
  const overflow = await page.evaluate(() => document.scrollingElement.scrollWidth - window.innerWidth);
  if (overflow > 2) note(`[${role}] ${path} overflows horizontally by ${overflow}px at ${page.viewportSize().width}px`);
  return body;
}

// ── 1. Login screen ──
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await page.goto(BASE + "/employees");
  if (!page.url().includes("/login")) note("unauthenticated visit to /employees was not redirected to /login");
  await page.screenshot({ path: `${SHOTS}/01-login.png` });
  await page.fill("#dev-email", "synthetic.suspended@key2nesthomeloans.com");
  await page.click("text=Sign in as synthetic user");
  await page.waitForSelector("text=Access denied");
  for (const refused of ["someone@gmail.com", "synthetic.itadmin@key2nesthomeloans.com", "synthetic.employee@key2nesthomeloans.com"]) {
    await page.reload();
    await page.fill("#dev-email", refused);
    await page.click("text=Sign in as synthetic user");
    await page.waitForSelector("text=Access denied");
  }
  ok("login screen: redirect; suspended, unknown and unmapped legacy accounts refused");
  await ctx.close();
}

// ── 2. Every role: every navigation link, every tab, first detail page ──
for (const role of ROLES) {
  console.log(`\n${role}`);
  const { ctx, page } = await session(role);
  const links = await page.$$eval("nav.nav a", (as) => as.map((a) => a.getAttribute("href")));
  let pages = 0;
  for (const href of links) {
    await check(page, role, href);
    pages++;
    const tabs = await page.$$eval("nav.tabs a", (as) => as.map((a) => a.getAttribute("href")));
    for (const t of tabs) { await check(page, role, t); pages++; }
  }
  // every section inside the areas, then the first detail page of each list the role can open
  const loanOfficer = role.startsWith("mlo");
  const inner = ["/knowledge", "/wiki", "/documents", "/announcements", "/compliance", "/compliance?tab=training", "/help", ...(loanOfficer ? [] : ["/employees"]),
    ...(["superadmin", "opsadmin", "hradmin"].includes(role) ? ["/onboarding", "/admin/access", "/admin/access?tab=profiles", "/admin/access?tab=types", "/admin/workflows", "/wiki/manage", "/announcements/manage"] : []),
    ...(role === "superadmin" ? ["/admin/system", "/admin/audit"] : [])];
  for (const p of inner) { await check(page, role, p); pages++; }
  for (const list of ["/employees", "/wiki", "/documents", "/announcements", "/onboarding"]) {
    if (loanOfficer && list === "/employees") continue;
    if (list === "/onboarding" && !inner.includes("/onboarding")) continue;
    await page.goto(BASE + list);
    await settled(page);
    const first = await page.$("main table tbody a, main article h2 a");
    if (first) { const href = await first.getAttribute("href"); await check(page, role, href); pages++; }
  }
  await check(page, role, "/profile"); pages++;
  // pages outside the role's navigation must show the restricted notice, not data
  const expectedNav = { superadmin: "Home|People|Knowledge|Admin", founder: "Home|People|Knowledge", opsadmin: "Home|People|Knowledge|Admin", hradmin: "Home|People|Knowledge|Admin", mlo: "Home|My Profile|Knowledge", mlo2: "Home|My Profile|Knowledge" }[role];
  const labels = (await page.$$eval("nav.nav a", (as) => as.map((a) => a.textContent.trim()))).join("|");
  if (labels !== expectedNav) note(`[${role}] navigation is "${labels}", expected "${expectedNav}"`);
  // hidden areas must stay closed to people without the permission, by direct URL
  const closed = { founder: ["/admin", "/admin/access", "/admin/security", "/admin/audit"], opsadmin: ["/finance", "/mortgage", "/admin/security", "/admin/audit", "/admin/system"], hradmin: ["/finance", "/admin/audit"],
    mlo: ["/finance", "/admin", "/admin/access", "/admin/audit", "/admin/security", "/onboarding", "/approvals"], mlo2: ["/finance", "/admin", "/admin/audit"] }[role] ?? [];
  for (const p of closed) {
    const body = await check(page, role, p);
    if (!/Access restricted/.test(body)) note(`[${role}] ${p} rendered content without permission`);
  }
  ok(`${pages} pages rendered without errors; restricted pages blocked`);
  await ctx.close();
}

// ── 3. Admin flows through the real UI ──
console.log("\nUI flows");
const stamp = Date.now().toString(36);
{
  const { ctx, page } = await session("hradmin", { deviceScaleFactor: 2 });
  // global search
  await page.fill('input[aria-label="Search the portal"]', "Harper");
  await page.waitForSelector(".search .pop a");
  ok("global search returns results");
  // quick action → add employee form
  await page.click("text=Quick actions");
  await page.click('[role=menu] >> text=Add employee');
  await page.waitForSelector("[role=dialog]");
  await page.click("[role=dialog] button[type=submit]"); // empty submit → browser/server validation, no record
  await page.fill("#f-first_name", "Browser");
  await page.fill("#f-last_name", `Tester-${stamp}`);
  await page.fill("#f-work_email", "synthetic.mlo@key2nesthomeloans.com"); // duplicate on purpose
  await page.fill("#f-designation", "Mortgage Loan Originator");
  for (const hidden of ["job_category", "manager_id", "department", "preferred_name", "responsibilities"]) if (await page.$(`#f-${hidden}`)) note(`employee form still shows ${hidden}`);
  await page.selectOption("#f-record_group", "loan_officer");
  if (!(await page.$("#f-nmls_id"))) note("NMLS ID is not offered for a Loan Officer");
  await page.screenshot({ path: `${SHOTS}/employee-create.png` });
  await page.fill("#f-joining_date", "2027-02-01");
  await page.click("[role=dialog] button[type=submit]");
  await page.waitForSelector("[role=dialog] >> text=already exists");
  ok("duplicate employee is refused with a clear message and the form stays open");
  await page.fill("#f-work_email", `browser.${stamp}@key2nesthomeloans.com`);
  await page.click("[role=dialog] button[type=submit]");
  await page.waitForURL(/\/employees\/[0-9a-f-]{36}$/);
  await settled(page);
  const profile = await page.locator("main").innerText();
  const code = profile.match(/K2N-E-\d{4}/)?.[0];
  if (!code) note("new employee profile does not show an Employee ID");
  if (!/1A · Company email/.test(profile) || !/10 · Funding walkthrough/.test(profile)) note("new employee profile does not show the SOP onboarding steps");
  if (!/no portal access/i.test(profile)) note("a new employee appears to have portal access");
  if (!/BSA\/AML Training/.test(profile)) note("new employee profile does not show the initial training record");
  ok(`employee created through the form → ${code}, onboarding + training generated`);
  await page.screenshot({ path: `${SHOTS}/employee-profile.png`, fullPage: true });
  const empUrl = page.url();
  // edit → dependent views
  await page.click("text=Edit employee");
  await page.fill("#f-designation", "Senior Mortgage Loan Originator");
  await page.click("[role=dialog] button[type=submit]");
  await page.waitForSelector("[role=dialog]", { state: "detached" });
  await page.waitForSelector("text=Senior Mortgage Loan Originator");
  // refresh persistence
  await page.reload();
  await settled(page);
  if (!(await page.locator("main").innerText()).includes("Senior Mortgage Loan Originator")) note("edit did not persist after reload");
  ok("edit persisted after reload");
  // onboarding: complete a stage with a note
  await page.click("text=Open workflow");
  await page.waitForURL(/\/onboarding\//);
  await settled(page);
  await page.screenshot({ path: `${SHOTS}/onboarding.png`, fullPage: true });
  await page.locator(".stage", { hasText: "1B · NMLS sponsorship" }).getByRole("button", { name: "Done", exact: true }).click();
  await page.fill("[role=dialog] textarea", "Approved in every state (browser test)");
  await page.click("[role=dialog] >> text=Confirm");
  await page.waitForSelector("[role=dialog]", { state: "detached" });
  await page.waitForFunction(() => { const el = [...document.querySelectorAll(".stage")].find((x) => x.innerText.includes("6 · Lender introductions")); return el && el.classList.contains("ready"); });
  ok("completing 1B opened step 6, as the SOP requires");
  // document upload through the form
  await page.goto(BASE + "/documents?new=1");
  await page.waitForSelector("[role=dialog]");
  const folder = await page.$eval("#f-folder_id", (s) => [...s.options].find((o) => o.text.endsWith("Policies")).value);
  await page.selectOption("#f-folder_id", folder);
  await page.fill("#f-title", `Browser upload ${stamp}`);
  await page.setInputFiles("#f-file", { name: "browser-upload.txt", mimeType: "text/plain", buffer: Buffer.from("Synthetic browser upload\n") });
  await page.click("[role=dialog] button[type=submit]");
  await page.waitForURL(/\/documents\/[0-9a-f-]{36}$/);
  await settled(page);
  const frame = page.frameLocator("iframe.preview");
  await frame.locator("body").waitFor();
  if (!(await frame.locator("body").innerText()).includes("Synthetic browser upload")) note("document preview does not show the uploaded content");
  ok("document uploaded through the form and previewed");
  // individual document access: deny one Loan Officer, see it listed, remove it
  await page.click("text=Add person");
  await page.selectOption("#f-user_id", { label: "Indigo Sample-MLO" });
  await page.selectOption("#f-effect", "deny");
  await page.fill("#f-reason", "Browser test: individual denial");
  await page.click("[role=dialog] button[type=submit]");
  await page.waitForSelector("[role=dialog]", { state: "detached" });
  await page.waitForFunction(() => /deny\s+Indigo Sample-MLO/i.test(document.querySelector("#access").innerText));
  await page.locator("#access").screenshot({ path: `${SHOTS}/14-document-access.png` });
  await page.locator("#access li", { hasText: "Indigo" }).getByRole("button", { name: "Remove" }).click();
  await page.click("[role=dialog] >> text=Confirm");
  await page.waitForFunction(() => !/Indigo/.test(document.querySelector("#access").innerText));
  ok("individual document access entry added and removed");
  // the standard way to add a document: a link to the file in Google Drive
  await page.goto(BASE + "/documents?link=1");
  await page.waitForSelector("[role=dialog]");
  await page.selectOption("#f-folder_id", folder);
  await page.fill("#f-title", `Browser link ${stamp}`);
  await page.fill("#f-url", "not-a-link");
  await page.click("[role=dialog] button[type=submit]");
  await page.waitForSelector("[role=dialog] >> text=Google Drive or Google Docs link");
  await page.fill("#f-url", "https://drive.google.com/file/d/SYNTHETIC-EXAMPLE/view");
  await page.click("[role=dialog] button[type=submit]");
  await page.waitForURL(/\/documents\/[0-9a-f-]{36}$/);
  await settled(page);
  if (!(await page.locator("main").innerText()).includes("Open in Google Drive")) note("a link document does not offer Open in Google Drive");
  ok("document added as a Google Drive link (invalid address refused)");
  await page.screenshot({ path: `${SHOTS}/05-document.png` });
  // logout
  await page.click('button[aria-label^="Account menu"]');
  await page.click("text=Sign out");
  await page.waitForURL(/\/login/);
  await page.goto(empUrl);
  if (!page.url().includes("/login")) note("after sign-out a protected page was still reachable");
  ok("sign-out ends the session");
  await ctx.close();
}
{
  // wiki: author → approver → reader
  const title = `Browser article ${stamp}`;
  const a = await session("opsadmin");
  await a.page.goto(BASE + "/wiki/new");
  await a.page.fill("#f-title", title);
  await a.page.selectOption("#f-category", "Policies and procedures");
  await a.page.selectOption("#f-audience", "general");
  await a.page.fill("#f-body", "# Purpose\n\nSynthetic **browser test** article.\n\n- one\n- two");
  await a.page.click("text=Save draft");
  await a.page.waitForURL(/\/wiki\/browser-article/);
  await settled(a.page);
  const slug = new URL(a.page.url()).pathname;
  await a.page.click("text=Submit for approval");
  await a.page.waitForSelector("text=in review");
  await a.ctx.close();
  const r = await session("mlo");
  await r.page.goto(BASE + slug);
  await settled(r.page);
  if (!/Not found/.test(await r.page.locator("main").innerText())) note("employee can open an unpublished article");
  const f = await session("founder");
  await f.page.goto(BASE + "/approvals");
  await settled(f.page);
  await f.page.locator("li", { hasText: title }).getByRole("button", { name: "Approve & publish" }).click();
  await f.page.waitForFunction((t) => !document.querySelector("main").innerText.includes(t), title);
  await f.ctx.close();
  await r.page.goto(BASE + slug);
  await settled(r.page);
  const text = await r.page.locator("main").innerText();
  if (!text.includes("Purpose") || !text.includes("browser test")) note("published article is not readable by an employee");
  ok("wiki: draft hidden → submitted → approved by a second person → visible to employees");
  await r.page.screenshot({ path: `${SHOTS}/06-wiki-article.png` });
  await r.ctx.close();
}

// ── 3b. Security administration through the real UI ──
{
  const { ctx, page } = await session("superadmin", { deviceScaleFactor: 2 });
  await page.goto(BASE + "/admin/access?tab=profiles");
  await settled(page);
  await page.screenshot({ path: `${SHOTS}/11-security-profiles.png`, fullPage: true });
  await page.click("text=New profile");
  await page.fill("#f-name", `Browser Profile ${stamp}`);
  await page.click("[role=dialog] button[type=submit]");
  await page.waitForURL(/profile=custom_browser_profile/);
  await settled(page);
  const box = page.getByLabel(`K2N Wiki: view for Browser Profile ${stamp}`);
  if (await box.isChecked()) note("a new profile did not start with minimum access");
  await box.click(); // the box ticks only after the server confirms the change
  await page.waitForSelector("text=Granted wiki.view");
  await page.reload();
  await settled(page);
  if (!(await page.getByLabel(`K2N Wiki: view for Browser Profile ${stamp}`).isChecked())) note("profile permission did not persist");
  if (!/Inactive/.test(await page.locator("main").innerText())) note("a new profile is not inactive by default");
  ok("security profile created (inactive, minimum access) and a permission granted through the matrix");
  // individual override on a Loan Officer, from the employee profile
  await page.goto(BASE + "/employees");
  await settled(page);
  await page.click("main table >> text=Harper Sample-MLO");
  await page.waitForURL(/\/employees\/[0-9a-f-]{36}$/);
  await settled(page);
  await page.click("text=Add override");
  await page.selectOption("#f-module", "documents");
  await page.selectOption("#f-action", "create");
  await page.selectOption("#f-effect", "grant");
  await page.fill("#f-reason", "Browser test: approved to upload documents");
  await page.click("[role=dialog] button[type=submit]");
  await page.waitForSelector("[role=dialog]", { state: "detached" });
  await page.waitForFunction(() => /grant\s+Documents: create/i.test(document.querySelector("#security").innerText));
  await page.locator("#security").screenshot({ path: `${SHOTS}/12-employee-security.png` });
  await page.locator("#security li", { hasText: "Documents: create" }).getByRole("button", { name: "Remove" }).click();
  await page.click("[role=dialog] >> text=Confirm");
  await page.waitForFunction(() => !/Documents: create/i.test(document.querySelector("#security ul.list")?.innerText ?? ""));
  ok("individual override added, shown in effective permissions and history, then removed");
  await ctx.close();
}
{
  // a Loan Officer sees only their own record
  const { ctx, page } = await session("mlo2", { deviceScaleFactor: 2 });
  await page.goto(BASE + "/employees");
  await settled(page);
  const text = await page.locator("main").innerText();
  if (!text.includes("Indigo") || /Harper|Sample-Founder|Sample-Ops/.test(text)) note("Loan Officer directory is not limited to their own record");
  await page.fill('input[aria-label="Search the portal"]', "Sample");
  await page.waitForSelector(".search .pop");
  await page.waitForFunction(() => !/Searching/.test(document.querySelector(".search .pop").innerText));
  if (/Harper|Founder|Devon|Emery/.test(await page.locator(".search .pop").innerText())) note("Loan Officer search reveals other employees");
  await page.screenshot({ path: `${SHOTS}/13-loan-officer-directory.png` });
  ok("Loan Officer: directory and search show only their own record");
  await ctx.close();
}

// ── 4. Mobile ──
{
  const { ctx, page } = await session("opsadmin", { ...devices["iPhone 13"] });
  for (const p of ["/", "/employees", "/knowledge", "/wiki", "/documents", "/compliance", "/admin", "/admin/workflows"]) await check(page, "mobile", p);
  await page.goto(BASE + "/");
  await settled(page);
  await page.screenshot({ path: `${SHOTS}/07-mobile-dashboard.png` });
  await page.click('button[aria-label="Open navigation"]');
  await page.waitForSelector(".sidebar.open");
  await page.screenshot({ path: `${SHOTS}/08-mobile-nav.png` });
  await page.click(".sidebar.open >> text=People");
  await page.waitForURL(/\/employees/);
  await settled(page);
  if (await page.$(".sidebar.open")) note("mobile drawer stayed open after navigation");
  await page.click("text=Add employee");
  await page.waitForSelector("[role=dialog]");
  await page.screenshot({ path: `${SHOTS}/09-mobile-form.png` });
  ok("mobile: pages fit the viewport, drawer navigation and forms work");
  await ctx.close();
}
// ── 5. The four primary areas, and Home for each approved profile ──
{
  const { ctx, page } = await session("superadmin", { deviceScaleFactor: 2 });
  for (const [path, name] of [["/", "area-home"], ["/employees", "area-people"], ["/knowledge", "area-knowledge"], ["/admin", "area-admin"], ["/compliance", "people-licensing"], ["/admin/access?tab=types", "admin-employee-types"]]) {
    await page.goto(BASE + path);
    await settled(page);
    await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
  }
  await ctx.close();
}
for (const [role, label] of [["superadmin", "super-admin"], ["founder", "founder"], ["opsadmin", "admin"], ["mlo", "loan-officer"]]) {
  const { ctx, page } = await session(role, { deviceScaleFactor: 2 });
  await settled(page);
  const text = await page.locator("main").innerText();
  if (!/Welcome to Key2Nest/.test(text) || !/Company announcements/.test(text)) note(`[${role}] Home is not the landing page`);
  if (/Active employees|Renewals due|Open reconciliation|next tasks|training requirements/i.test(text)) note(`[${role}] Home still shows operational content`);
  await page.screenshot({ path: `${SHOTS}/home-${label}.png`, fullPage: true });
  if (role === "mlo") { await page.goto(BASE + "/profile"); await settled(page); await page.screenshot({ path: `${SHOTS}/my-profile-loan-officer.png`, fullPage: true }); }
  await ctx.close();
}
ok("Home is a landing page for all four profiles");

await browser.close();
writeFileSync(`${SHOTS}/result.json`, JSON.stringify({ problems }, null, 2));
console.log(problems.length ? `\n${problems.length} PROBLEM(S)` : "\nAll browser checks passed.");
process.exit(problems.length ? 1 : 0);
