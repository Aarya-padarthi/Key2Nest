-- Key2Nest Internal Portal — core schema.
-- Conventions: uuid primary keys (stable identifiers), human-readable business codes
-- generated from sequences, `version` for optimistic concurrency, `archived_at` instead
-- of deletion for business records.

create sequence employee_code_seq;
create sequence lead_code_seq;
create sequence loan_code_seq;

-- ───────────────────────── Access control ─────────────────────────
create table roles (
  key text primary key,
  name text not null,
  description text not null default '',
  sort int not null default 0
);

create table role_permissions (
  role text not null references roles(key) on delete cascade,
  module text not null,
  action text not null check (action in ('view','view_all','create','edit','approve','export','archive','delete','manage')),
  primary key (role, module, action)
);

-- ───────────────────────── Employees ─────────────────────────
create table employees (
  id uuid primary key default gen_random_uuid(),
  employee_code text not null unique default ('K2N-E-' || lpad(nextval('employee_code_seq')::text, 4, '0')),
  first_name text not null check (length(trim(first_name)) > 0),
  last_name text not null check (length(trim(last_name)) > 0),
  preferred_name text,
  work_email text not null,
  work_phone text,
  designation text not null,
  department text not null,
  job_category text not null check (job_category in ('management','mlo','processor','administration','finance','compliance','it','other')),
  manager_id uuid references employees(id),
  joining_date date,
  employment_status text not null default 'pending_start'
    check (employment_status in ('pending_start','active','on_leave','offboarding','inactive')),
  nmls_id text,
  responsibilities text,
  personnel_folder_id uuid,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz,
  check (manager_id is null or manager_id <> id)
);
create unique index employees_work_email_uq on employees (lower(work_email));
create unique index employees_nmls_uq on employees (nmls_id) where nmls_id is not null;

-- Confidential personnel details are held apart from directory information.
create table personnel_records (
  employee_id uuid primary key references employees(id),
  personal_email text,
  personal_phone text,
  emergency_contact text,
  confidential_notes text,
  version int not null default 1,
  updated_at timestamptz not null default now()
);

create table employee_system_access (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references employees(id),
  system_name text not null,
  access_type text not null check (access_type in ('system','lender')),
  status text not null default 'requested' check (status in ('requested','granted','revoked')),
  granted_on date,
  notes text,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create unique index employee_system_access_uq on employee_system_access (employee_id, lower(system_name)) where archived_at is null;

-- ───────────────────────── Portal users & sessions ─────────────────────────
create table portal_users (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid unique references employees(id),
  email text not null,
  display_name text not null,
  google_sub text unique,
  role text not null references roles(key),
  status text not null default 'pending' check (status in ('pending','active','suspended','deactivated')),
  last_login_at timestamptz,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references portal_users(id)
);
create unique index portal_users_email_uq on portal_users (lower(email));

create table sessions (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique,
  user_id uuid not null references portal_users(id),
  csrf_token text not null,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  ip text,
  user_agent text
);
create index sessions_user_idx on sessions (user_id);

create table rate_limits (
  bucket text not null,
  window_start timestamptz not null,
  hits int not null default 0,
  primary key (bucket, window_start)
);

-- ───────────────────────── Audit ─────────────────────────
create table audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor_user_id uuid references portal_users(id),
  actor_label text,
  action text not null,
  entity_type text not null,
  entity_id text,
  summary text not null,
  changes jsonb,
  ip text
);
create index audit_entity_idx on audit_log (entity_type, entity_id);
create index audit_at_idx on audit_log (at desc);

-- ───────────────────────── Documents ─────────────────────────
create table folders (
  id uuid primary key default gen_random_uuid(),
  parent_id uuid references folders(id),
  name text not null,
  path text not null unique,
  access_module text not null,
  is_frozen boolean not null default false,
  drive_folder_ref text, -- stable Google Shared Drive folder ID once the integration is authorised
  created_at timestamptz not null default now()
);
alter table employees add constraint employees_personnel_folder_fk foreign key (personnel_folder_id) references folders(id);

create table documents (
  id uuid primary key default gen_random_uuid(),
  folder_id uuid not null references folders(id),
  title text not null check (length(trim(title)) > 0),
  category text,
  description text,
  storage_provider text not null check (storage_provider in ('local_synthetic','google_drive')),
  current_version int not null default 1,
  created_by uuid references portal_users(id),
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create unique index documents_title_uq on documents (folder_id, lower(title)) where archived_at is null;

create table document_versions (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references documents(id),
  version_no int not null,
  storage_ref text not null,
  file_name text not null,
  mime_type text not null,
  size_bytes bigint not null,
  sha256 text not null,
  uploaded_by uuid references portal_users(id),
  uploaded_at timestamptz not null default now(),
  unique (document_id, version_no)
);

create table document_links (
  document_id uuid not null references documents(id),
  entity_type text not null,
  entity_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (document_id, entity_type, entity_id)
);

create table archive_requests (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references documents(id),
  reason text not null,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  requested_by uuid not null references portal_users(id),
  decided_by uuid references portal_users(id),
  decided_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index archive_requests_pending_uq on archive_requests (document_id) where status = 'pending';

-- ───────────────────────── Workflows / onboarding ─────────────────────────
create table workflow_templates (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('onboarding','offboarding')),
  name text not null unique,
  applies_to text[] not null default '{}', -- job categories
  is_active boolean not null default true,
  config_status text not null default 'pending_configuration' check (config_status in ('pending_configuration','confirmed')),
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table workflow_template_stages (
  id uuid primary key default gen_random_uuid(),
  template_id uuid not null references workflow_templates(id),
  stage_key text not null,
  name text not null,
  description text,
  owner_role text not null references roles(key),
  sort int not null default 0,
  depends_on text[] not null default '{}', -- stage keys that must complete first; stages with equal readiness run in parallel
  due_offset_days int,
  required_documents text[] not null default '{}',
  completion_criteria text,
  is_active boolean not null default true,
  version int not null default 1,
  unique (template_id, stage_key)
);

create table onboarding_instances (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references employees(id),
  template_id uuid not null references workflow_templates(id),
  kind text not null check (kind in ('onboarding','offboarding')),
  status text not null default 'in_progress' check (status in ('in_progress','completed','cancelled')),
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  unique (employee_id, template_id)
);

create table onboarding_stages (
  id uuid primary key default gen_random_uuid(),
  instance_id uuid not null references onboarding_instances(id),
  employee_id uuid not null references employees(id),
  stage_key text not null,
  name text not null,
  description text,
  owner_role text not null references roles(key),
  sort int not null default 0,
  depends_on text[] not null default '{}',
  required_documents text[] not null default '{}',
  completion_criteria text,
  due_date date,
  status text not null default 'blocked' check (status in ('blocked','ready','in_progress','completed','exception','skipped')),
  exception_note text,
  completion_note text,
  completed_by uuid references portal_users(id),
  completed_at timestamptz,
  version int not null default 1,
  updated_at timestamptz not null default now(),
  unique (instance_id, stage_key)
);

-- ───────────────────────── Tasks ─────────────────────────
create table tasks (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(trim(title)) > 0),
  description text,
  assignee_user_id uuid references portal_users(id),
  assignee_role text references roles(key),
  module text,
  source_type text,
  source_id uuid,
  related_employee_id uuid references employees(id),
  priority text not null default 'normal' check (priority in ('low','normal','high','urgent')),
  due_date date,
  status text not null default 'open' check (status in ('open','in_progress','blocked','done','cancelled')),
  completion_evidence text,
  evidence_document_id uuid references documents(id),
  completed_at timestamptz,
  completed_by uuid references portal_users(id),
  created_by uuid references portal_users(id),
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz,
  check (assignee_user_id is not null or assignee_role is not null)
);
-- Idempotent workflow task generation: one task per workflow source.
create unique index tasks_source_uq on tasks (source_type, source_id) where source_type is not null;

create table task_dependencies (
  task_id uuid not null references tasks(id),
  depends_on_task_id uuid not null references tasks(id),
  primary key (task_id, depends_on_task_id),
  check (task_id <> depends_on_task_id)
);

create table task_comments (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references tasks(id),
  author_id uuid not null references portal_users(id),
  body text not null check (length(trim(body)) > 0),
  created_at timestamptz not null default now()
);

-- ───────────────────────── Wiki ─────────────────────────
create table wiki_articles (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  title text not null check (length(trim(title)) > 0),
  category text not null,
  tags text[] not null default '{}',
  summary text,
  body text not null default '',
  status text not null default 'draft' check (status in ('draft','in_review','published','archived')),
  owner_id uuid not null references portal_users(id),
  submitted_by uuid references portal_users(id),
  approved_by uuid references portal_users(id),
  published_at timestamptz,
  last_reviewed_on date,
  next_review_on date,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table wiki_versions (
  id uuid primary key default gen_random_uuid(),
  article_id uuid not null references wiki_articles(id),
  version_no int not null,
  title text not null,
  body text not null,
  status text not null,
  edited_by uuid references portal_users(id),
  edited_at timestamptz not null default now(),
  note text,
  unique (article_id, version_no)
);

create table wiki_feedback (
  id uuid primary key default gen_random_uuid(),
  article_id uuid not null references wiki_articles(id),
  body text not null check (length(trim(body)) > 0),
  status text not null default 'open' check (status in ('open','resolved','dismissed')),
  created_by uuid not null references portal_users(id),
  created_at timestamptz not null default now(),
  resolved_by uuid references portal_users(id)
);

-- ───────────────────────── Announcements ─────────────────────────
create table announcements (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(trim(title)) > 0),
  body text not null,
  audience text not null default 'company' check (audience in ('company','department')),
  audience_department text,
  is_important boolean not null default false,
  requires_ack boolean not null default false,
  status text not null default 'draft' check (status in ('draft','in_review','scheduled','published','archived')),
  publish_at timestamptz,
  published_at timestamptz,
  created_by uuid not null references portal_users(id),
  submitted_by uuid references portal_users(id),
  approved_by uuid references portal_users(id),
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (audience = 'company' or audience_department is not null)
);

create table announcement_acks (
  announcement_id uuid not null references announcements(id),
  user_id uuid not null references portal_users(id),
  acked_at timestamptz not null default now(),
  primary key (announcement_id, user_id)
);

create table notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references portal_users(id),
  title text not null,
  body text,
  href text,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index notifications_user_idx on notifications (user_id, created_at desc);

-- Local test outbox. Nothing here is ever transmitted externally in development.
create table outbox (
  id uuid primary key default gen_random_uuid(),
  channel text not null check (channel in ('email','chat')),
  recipient text not null,
  subject text not null,
  body text not null,
  status text not null default 'queued' check (status in ('queued','captured','failed')),
  attempts int not null default 0,
  last_error text,
  source_type text,
  source_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ───────────────────────── Compliance & licensing ─────────────────────────
create table company_licences (
  id uuid primary key default gen_random_uuid(),
  state text not null check (state ~ '^[A-Z]{2}$'),
  licence_type text not null,
  licence_number text,
  status text not null default 'pending' check (status in ('not_started','pending','active','expired','surrendered','withdrawn')),
  issued_on date,
  renewal_due_on date,
  owner_user_id uuid references portal_users(id),
  notes text,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create unique index company_licences_uq on company_licences (state, lower(licence_type)) where archived_at is null;

create table mlo_licences (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references employees(id),
  state text not null check (state ~ '^[A-Z]{2}$'),
  licence_type text not null default 'MLO',
  licence_number text,
  status text not null default 'not_started' check (status in ('not_started','pending','active','expired','surrendered','withdrawn')),
  sponsorship_status text not null default 'not_requested' check (sponsorship_status in ('not_requested','requested','approved','removed')),
  issued_on date,
  renewal_due_on date,
  notes text,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create unique index mlo_licences_uq on mlo_licences (employee_id, state, lower(licence_type)) where archived_at is null;

create table training_requirements (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  applies_to text[] not null default '{}',
  is_active boolean not null default true,
  config_status text not null default 'pending_configuration' check (config_status in ('pending_configuration','confirmed')),
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);

create table training_records (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references employees(id),
  name text not null,
  status text not null default 'required' check (status in ('required','in_progress','completed','expired','waived')),
  due_on date,
  completed_on date,
  expires_on date,
  certificate_document_id uuid references documents(id),
  notes text,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create unique index training_records_uq on training_records (employee_id, lower(name)) where archived_at is null;

create table compliance_exceptions (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text,
  severity text not null default 'medium' check (severity in ('low','medium','high')),
  status text not null default 'open' check (status in ('open','in_progress','resolved')),
  owner_user_id uuid references portal_users(id),
  related_employee_id uuid references employees(id),
  due_on date,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);

-- ───────────────────────── Mortgage operations (ARIVE remains authoritative) ─────────────────────────
create table lenders (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  channel text not null default 'wholesale' check (channel in ('wholesale','correspondent','warehouse')),
  status text not null default 'active' check (status in ('prospect','active','inactive')),
  reference_notes text,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create unique index lenders_name_uq on lenders (lower(name)) where archived_at is null;

create table leads (
  id uuid primary key default gen_random_uuid(),
  lead_code text not null unique default ('K2N-LD-' || lpad(nextval('lead_code_seq')::text, 6, '0')),
  contact_label text not null, -- non-identifying working label; borrower PII stays in ARIVE
  source text,
  status text not null default 'new' check (status in ('new','contacted','qualified','converted','closed_lost')),
  assigned_mlo_id uuid references employees(id),
  arive_ref text,
  notes text,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create unique index leads_arive_uq on leads (arive_ref) where arive_ref is not null;

create table loans (
  id uuid primary key default gen_random_uuid(),
  loan_code text not null unique default ('K2N-LN-' || lpad(nextval('loan_code_seq')::text, 6, '0')),
  lead_id uuid unique references leads(id), -- one loan per lead; lead data is referenced, never copied
  assigned_mlo_id uuid references employees(id),
  processor_id uuid references employees(id),
  lender_id uuid references lenders(id),
  channel text not null default 'wholesale' check (channel in ('wholesale','correspondent')),
  milestone text not null,
  funding_status text not null default 'not_funded' check (funding_status in ('not_funded','scheduled','funded','cancelled')),
  arive_ref text,
  notes text,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create unique index loans_arive_uq on loans (arive_ref) where arive_ref is not null;

-- ───────────────────────── Finance (no calculation logic — amounts are entered, never derived) ─────────────────────────
create table compensation_records (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references employees(id),
  loan_id uuid references loans(id),
  record_type text not null check (record_type in ('mlo_compensation','incentive','processing_fee')),
  period text not null check (period ~ '^\d{4}-\d{2}$'),
  amount_cents bigint not null check (amount_cents >= 0),
  payment_status text not null default 'pending' check (payment_status in ('pending','approved','paid','on_hold')),
  notes text,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create unique index compensation_uq on compensation_records (employee_id, coalesce(loan_id, '00000000-0000-0000-0000-000000000000'::uuid), record_type, period) where archived_at is null;

create table reconciliation_items (
  id uuid primary key default gen_random_uuid(),
  recon_type text not null check (recon_type in ('wire','mcr','accounting')),
  period text not null check (period ~ '^\d{4}-(\d{2}|Q[1-4])$'),
  status text not null default 'open' check (status in ('open','in_progress','reconciled','exception')),
  document_id uuid references documents(id),
  notes text,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create unique index reconciliation_uq on reconciliation_items (recon_type, period) where archived_at is null;

-- ───────────────────────── Administration & security ─────────────────────────
create table settings (
  key text primary key,
  value jsonb not null,
  description text not null default '',
  version int not null default 1,
  updated_at timestamptz not null default now()
);

create table integrations (
  key text primary key,
  name text not null,
  purpose text not null,
  status text not null default 'not_connected' check (status in ('not_connected','test_adapter','connected','error')),
  detail text,
  version int not null default 1,
  updated_at timestamptz not null default now()
);

create table devices (
  id uuid primary key default gen_random_uuid(),
  asset_tag text not null,
  device_type text not null check (device_type in ('laptop','desktop','phone','tablet','other')),
  platform text,
  assigned_employee_id uuid references employees(id),
  status text not null default 'in_use' check (status in ('in_stock','in_use','retired','lost')),
  management_status text not null default 'not_verified' check (management_status in ('not_verified','enrolled','not_enrolled')),
  notes text,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create unique index devices_tag_uq on devices (lower(asset_tag)) where archived_at is null;

create table security_exceptions (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text,
  severity text not null default 'medium' check (severity in ('low','medium','high')),
  status text not null default 'open' check (status in ('open','accepted','remediated')),
  owner_user_id uuid references portal_users(id),
  review_on date,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);

create table backup_records (
  id uuid primary key default gen_random_uuid(),
  system_name text not null,
  backup_type text not null check (backup_type in ('backup','restore_test')),
  performed_on date not null,
  result text not null check (result in ('success','failed','partial')),
  verified_by_user_id uuid references portal_users(id),
  notes text,
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
