# Key2Nest Internal Operations Portal

Internal portal for authorised Key2Nest Home Loans personnel. **Status: development-ready.**
Not UAT-ready and not production-ready (see §7–§9). All data in this repository is synthetic.

Labels used below: **CONFIRMED** (evidence exists) · **ASSUMPTION** (needs validation) ·
**NOT VERIFIED** (no test evidence) · **BLOCKED** (needs an external dependency or approval).

## 1. Run it locally

Requirements: Node.js 22+, PostgreSQL 16 (local).

```bash
cd portal
npm install
cp .env.example .env.local      # then set the two database passwords
createdb k2n_portal             # and: createdb k2n_portal_test (for the test suite)
npm run db:reset                # applies migrations, loads the synthetic dataset
npm run dev                     # http://localhost:3000
```

Sign in on the login page with a synthetic account (development sign-in, no password):
`synthetic.<role>@key2nesthomeloans.com`, where `<role>` is one of
`superadmin, founder, opsadmin, hradmin` (both Admin), `mlo, mlo2` (both Loan Officer). The
remaining synthetic accounts (`itadmin`, `employee`, `suspended`, `pending`, …) are refused by design.

| Command | Purpose |
|---|---|
| `npm test` | Production build, then 169 API/database tests against the built app on a throw-away database |
| `npm run test:e2e` | Browser checks against a running `npm run dev` (needs Playwright on the machine) |
| `npm run typecheck` / `npm run lint` / `npm run build` | Static checks and production build |
| `npm run db:migrate` | Apply new migrations only · `npm run db:reset` rebuilds a **local** database (refuses non-local hosts) |

## 2. Architecture (material decisions)

- **One Next.js (App Router, TypeScript) application, one PostgreSQL database.** No microservices,
  no background workers. Dependencies: `next`, `react`, `pg`, `zod`, `jose`.
- **Authorization is enforced twice.** Server handlers check the permission matrix; PostgreSQL
  row-level security re-checks every query. The app connects as `k2n_app`, a role that owns no
  tables, cannot delete business records and cannot modify the audit log. Each request runs in one
  transaction bound to the signed-in user (`db/migrations/002_access_policies.sql`).
- **Permissions live in the database** (`role_permissions`), default-deny, editable only by a
  super administrator, never for their own role.
- **Stable identifiers.** UUID primary keys; permanent business codes from sequences
  (`K2N-E-0001`, `K2N-LD-000001`, `K2N-LN-000001`). Email, name and list position are never keys.
- **Single entry.** Creating an employee runs one transaction that issues the Employee ID and
  creates the personnel placeholder, document folder reference, onboarding workflow, first tasks and
  training records. Workflow tasks and stages are the same record seen two ways.
- **Optimistic concurrency** on every editable record (`version`); stale writes get HTTP 409.
- **Archive, not delete.** The application role has no DELETE right on business tables.
- **Documents**: metadata and stable references in the database; bytes behind a storage adapter.
  Development uses a local synthetic repository (`.data/documents`). The Google Drive adapter is an
  interface that fails loudly — it is not connected.
- **Authoritative sources**: employee record → name/work email of the portal account, directory,
  onboarding, licensing, tasks. ARIVE remains authoritative for loan and borrower data (the portal
  stores assignments, milestones and an ARIVE reference only). Google Sheets is not used as a store.

## 3. Authentication

- Google Workspace sign-in via OpenID Connect authorization-code flow with state, nonce and PKCE
  (`src/app/api/auth/google/*`). The ID token's signature, issuer, audience and expiry are verified
  with `jose`; then `email_verified`, the `hd` hosted-domain claim **and** the email domain must
  match `K2N_ALLOWED_HD`. A personal Gmail account has no `hd` and is refused.
- A valid company identity is not enough: an **approved, active portal user** must exist. On first
  sign-in the account is bound to Google's stable `sub`; afterwards only that subject matches.
- Sessions: random 256-bit token, stored hashed; HttpOnly, SameSite=Lax cookie (Secure in
  production); 30-minute idle and 8-hour absolute expiry (configurable); status and permissions are
  re-read from the database on every request; deactivation revokes sessions immediately.
- CSRF: same-origin check plus a per-session token on every state-changing request.
- Development sign-in exists only when `NODE_ENV !== "production"` and `K2N_DEV_AUTH=1`; the
  production build answers 404 on that route regardless of environment variables (tested).

To enable Google sign-in (BLOCKED — needs a Workspace administrator): create an **Internal** OAuth
client, add redirect URI `<K2N_BASE_URL>/api/auth/google/callback`, set `GOOGLE_CLIENT_ID`,
`GOOGLE_CLIENT_SECRET`, `K2N_BASE_URL`.

## 4. Security profiles (Approved Security Profile Requirements V1.0)

Exactly four profiles are active. The eleven earlier development roles remain only as **inactive
legacy profiles** (an inactive profile grants nothing). Profiles, permissions and record scopes are
data: new profiles are created under **Administration → Users & Security Profiles** with no code change.

`v` view · `va` view all · `c` create · `e` edit · `ap` approve · `x` export · `ar` archive · `m` manage. Blank = denied.

| Module | Super Admin | Partner / Founder | Admin | Loan Officer |
|---|---|---|---|---|
| Employee records it may **view** | all | Founders, Admins, LOs, staff (professional fields) | Admins, LOs, staff | own record only |
| Employee records it may **edit** | all | none | LOs, staff (Admins only with delegated `employees.manage`) | none |
| Employee directory | all | v | v c e ar x | v (own) |
| Confidential personnel *(protected)* | all | *(individual grant only)* | *(individual grant only)* | own |
| Onboarding / offboarding | all | | v e m | own |
| Compliance, licensing, training | all | v | v c e ar x m | own |
| K2N Wiki | all | v va ap | v va c e | v (general audience) |
| Documents | all | v ar (approve archive) | v c e m (manage individual access) | v (general folders + documents shared individually) |
| Announcements | all | v c ap | v c e | v |
| Tasks | all | v c e (own) | v va c e | v c e (own) |
| Mortgage operations | all | v va | *(configurable: assign mortgage permissions)* | v c e (assigned) |
| Finance — management summary, reconciliation *(protected)* | all | v | | |
| Finance — individual compensation (`view_all`, *protected*) | all | *(individual grant only)* | | |
| Users & security profiles *(protected)* | all | | v e (delegated: Loan Officer accounts) | |
| System configuration, audit, cybersecurity *(protected)* | all | | | |

How it resolves (one definition, in the database — `user_can()` in migration 004):
effective permission = profile permissions + individual grants − individual denials; **a denial
always wins**; Super Admin is full-access but still authenticated, CSRF-checked, validated and audited.

Delegation limits (enforced by database policies and triggers as well as handlers):
- Nobody can change their own profile, status or permissions, or the profile they belong to.
- Only a Super Admin can assign/remove Super Admin, change the four system profiles, grant
  *protected* permissions, delegate profile management, or activate a new profile.
- An Admin can assign and administer only profiles delegated to them (Loan Officer) and grant only
  permissions they hold themselves that are not protected. Profile management (`access.manage`) is
  not part of the Admin profile; a Super Admin grants it individually.
- The last active Super Admin cannot be removed, demoted, deactivated or restricted.
- New employees get no portal account; new accounts start **pending**; new profiles start **inactive** with no permissions.

Individual document authorisation (migration 005) sits on top of folder rules, in this order:
Super Admin → explicit **deny** for a person → explicit **grant** for a person (read-only, folder stays
hidden) → **restricted** flag (uploader, document managers and named people only) → folder rules.
It is enforced by the `documents` table policy, so URLs, previews, downloads, version downloads,
lists and search all follow it.

Home introduces the portal and shows only the signed-in person's own tasks, announcements and
training. Operational figures appear on each module's own page (`/api/metrics/<module>`), computed
under the viewer's permissions and record scope.

**Employee Type** (migration 007) classifies an employee record and is separate from Designation
(job title) and Security Profile (permissions). Partner / Founder, Admin and Loan Officer are
selectable; "Other staff (legacy)" is kept for existing records only. Types are data: add more under
**Users & Security Profiles → Employee types**. Onboarding workflows and training requirements apply
by Employee Type. A type with no workflow and no "not required" decision is **unconfigured**: its
employees are created, flagged on their profile and counted on the Onboarding page. Changing a type
never changes anyone's permissions. Job Category and Reporting Manager remain in the database but
are not shown, entered or exported.

Content classification: wiki articles carry an audience (`unclassified` → not publishable,
`general`, `management`); documents follow their folder's owning module; announcements are
company-wide or per department.

### Upgrading an existing database (e.g. the Codespace) — non-destructive

```bash
git pull
npm install
npm run db:migrate      # applies only the migrations not yet applied (004–008); do NOT run db:reset
```

Then restart `npx next dev -H 127.0.0.1 -p 3000`. Everyone is signed out once. Accounts after the
upgrade: `synthetic.superadmin@…` (Super Admin), `synthetic.founder@…` (Partner / Founder),
`synthetic.opsadmin@…` and `synthetic.hradmin@…` (Admin), `synthetic.mlo@…` and `synthetic.mlo2@…`
(Loan Officer). The other synthetic accounts were **not** mapped: they are pending on inactive
legacy profiles and are refused at sign-in until a Super Admin assigns a profile.

## 4a. Minimum viable portal (migration 008)

Four primary areas: **Home** (welcome, search, shortcuts, announcements), **People** (employee
profiles, MLO onboarding, licensing, training; shown to a Loan Officer as *My Profile*),
**Knowledge** (articles and policies, documents, announcements) and **Admin** (one landing page for
employees, access, knowledge, workflow configuration, system and audit).

- Mortgage Operations, Finance & Accounting, Cybersecurity, Tasks and Approvals have **no navigation
  entry**. Their pages, APIs, data and permission checks are unchanged; nothing was deleted.
- The employee form holds first name, last name, company email, phone, Employee Type, designation,
  NMLS ID (Loan Officers), joining date and employment status. Department, job category, reporting
  manager, preferred name and responsibilities stay in the database and are not shown or sent to the browser.
- An Employee Type can *suggest* a security profile when access is enabled. It never grants one,
  Super Admin can never be suggested, and new accounts start pending.
- MLO onboarding follows the company SOP (v0.1, **draft**): twelve steps with the SOP's order,
  dependencies and "done when" lines, the tracker's statuses (In progress, Waiting, Blocked, Done,
  N/A) and its "Cleared" milestone. Open items in the SOP are left unset. Owner labels are role
  descriptions; enter the named owners under Admin → Workflow configuration (they are stored in the
  database, not in this repository). Workflows already in progress keep their original steps.
- Documents are normally added as **Google Drive links** (reference only; no connection to Drive is
  made). Folder rules, the restricted flag and individual grants/denials apply to links as to files.
- **Mark as left** makes any employee inactive and revokes their portal access immediately.

## 5. Modules

| Module | State |
|---|---|
| Dashboards (management / admin / employee) | Functional; every figure is a live query under the viewer's permissions |
| Employees, profiles, offboarding | Functional |
| Onboarding workflows + configuration | Functional engine; **stage content is placeholder — the Key2Nest onboarding SOP was not available to this build** |
| K2N Wiki (drafts, approval, versions, feedback, search) | Functional; no AI assistant (interface stub only) |
| Document centre (frozen hierarchy, upload, versions, preview, links, archive requests) | Functional on the synthetic repository; Google Drive **not connected** |
| Announcements (approval, scheduling, acknowledgments) | Functional; notifications go to a local test outbox, nothing is sent |
| Tasks & approvals | Functional |
| Compliance & licensing | Functional record-keeping; no regulatory deadline is assumed |
| Mortgage operations | Foundation: leads, loans, lenders, lead→loan conversion, counts. No ARIVE connection, no processing rules |
| Finance & accounting | Restricted framework; amounts entered manually. **Calculations pending approved business logic** |
| Administration & cybersecurity | Users, roles, matrix, settings, integration register, audit log, outbox, health, devices, exceptions, backup records (manual records, not live telemetry) |

## 6. Verification evidence (CONFIRMED on 2026-12-01 in the build environment)

`npm test` → 169/169 passing against the production build, on a fresh database and again on a
database upgraded from the baseline (`K2N_TEST_FROM_BASELINE=1`); `tests/security.test.ts` holds the
security-profile authorization tests; `npm run test:e2e` → all checks passing;
`tsc --noEmit`, `eslint .` and `next build` clean.

| # | Acceptance criterion | Result | Evidence |
|---|---|---|---|
| 1 | Unauthenticated access blocked (pages + APIs) | PASS | `access.test.ts` AC1 |
| 2 | External/personal identities rejected | PASS (validation logic, locally signed tokens) · live Google **NOT VERIFIED** | `identity.test.ts` |
| 3 | Unapproved company identities rejected | PASS (same caveat) | `identity.test.ts`, `access.test.ts` AC3 |
| 4 | Deactivated users cut off | PASS | `access.test.ts` AC3/AC4 |
| 5 | No self-service role/privilege change | PASS (handler + database trigger) | `access.test.ts` AC5 |
| 6 | Direct URL/API access authorised | PASS | `access.test.ts` AC6 |
| 7 | Employees can't read others' confidential records | PASS | `access.test.ts` AC7 |
| 8 | Ops admins denied finance without permission | PASS | `access.test.ts` AC8 |
| 9 | Persistence across refresh and restart | PASS (second server process; browser reload) | `workflow.test.ts`, e2e |
| 10 | Updates propagate to dependent views | PASS | `workflow.test.ts` 9–10 |
| 11 | Onboarding stays linked to the right employee | PASS | `workflow.test.ts` AC11 |
| 12 | Duplicate prevention | PASS | `workflow.test.ts` AC12 |
| 13 | Wiki drafts hidden from employees | PASS | `content.test.ts` AC13 |
| 14 | Search respects permissions | PASS | `content.test.ts` AC14 |
| 15 | Synthetic upload and retrieval | PASS | `content.test.ts` AC15 |
| 16 | Unauthorised document access denied | PASS | `content.test.ts` AC16 |
| 17 | No false success on failure | PASS | `content.test.ts` AC17, `workflow.test.ts` |
| 18 | Concurrent updates handled | PASS | `workflow.test.ts` AC18 |
| 19 | Audit history | PASS (append-only at database level) | `workflow.test.ts` |
| 20 | No synthetic auth bypass in production build | PASS | `build.test.ts` AC20 |
| 21 | No credentials in source or client payloads | PASS (pattern scan of source and browser bundles) | `build.test.ts` AC21 |
| 22 | Automated tests pass | PASS | 169/169 |
| 23 | Type check, lint, production build | PASS | |
| 24 | Desktop and mobile usable | PASS (1440px and iPhone 13 emulation, Chromium only) | e2e |
| 25 | All navigation and action controls work | PARTIAL — every nav link, tab and first detail page for all four profiles (six accounts), plus the main create/edit/approve/upload flows, were exercised in a browser; not every button on every page was clicked | e2e |

## 7. Simulated or not verified

- Live Google Workspace sign-in (no OAuth client exists) — **NOT VERIFIED / BLOCKED**.
- Google Drive, Google Sheets, ARIVE, email/chat delivery, Workspace security, Apple MDM, Intune,
  Bitdefender — interfaces or register entries only. **None is connected.**
- Onboarding stages, training applicability, departments, loan milestones, the permission matrix
  and the display time zone (US Central) are placeholders/assumptions.
- Tested in Chromium only; no load, penetration or accessibility audit was performed.

## 8. Security limitations

- The portal does not enforce or verify Workspace MFA or device compliance.
- Hosted on the internet it is protected by authentication, not by network isolation.
- Row-level security trusts the application to set the acting user; it defends against handler
  mistakes, not against a compromised application server.
- CSP allows inline scripts/styles (framework requirement without nonces).
- Rate limiting is per user/IP in the database — adequate for an internal tool, not a DDoS control.
- File uploads are type/size checked but **not malware scanned**.
- No encryption-at-rest configuration, backup schedule or log retention is set up; these belong to
  the hosting environment. Record retention periods are not configured.
- This software has not been assessed against GLBA, the FTC Safeguards Rule, NMLS or state
  requirements, and no compliance is claimed.

## 9. Production-readiness checklist (all open)

- [ ] Management validates the permission matrix, departments, onboarding SOP stages, training rules, milestones
- [ ] Internal Google OAuth client created; live sign-in tested incl. refusal cases
- [ ] Hosting, managed PostgreSQL, secrets management and backups/restore test approved and provisioned
- [ ] Google Drive adapter implemented with per-user delegated access, after backup recovery and migration permissions are verified
- [ ] Notification adapter approved (sender, distribution lists)
- [ ] Finance calculation logic validated before any calculation is added
- [ ] Independent security review / penetration test; malware scanning for uploads
- [ ] Retention, incident-response and access-review procedures agreed
- [ ] UAT with real users on synthetic data, then a controlled data-migration plan

## 10. Open business decisions

1. Confirm the per-module details of the four-profile matrix in §4 where the requirements were silent (e.g. Founder licensing/training is read-only). Note: the management finance summary shows totals per status, type and period; with very few records a total can equal one person's amount.
2. Provide the MLO onboarding SOP so placeholder stages can be replaced.
3. Which roles require BSA/AML and other training; licence renewal rules per state.
4. Which record group non-LO staff belong to (`staff` today) and whether Admins may edit other Admins' records (currently no).
5. Per-employee subfolders under `Personnel_Records/<Employee ID>` — acceptable within the frozen structure?
6. What employment status change, if any, onboarding completion should trigger (currently none).
7. Hosting model and whether network-level restriction is required in addition to sign-in.
