-- Approved security profile model (V1.0). Non-destructive: no table is dropped or truncated,
-- employee identifiers, workflows, documents and audit history are preserved.
--
--  * `roles` becomes the database-driven security profile table. Exactly four profiles are
--    active: Super Admin, Partner / Founder, Admin, Loan Officer. The earlier development
--    roles remain as INACTIVE legacy profiles (an inactive profile grants no access).
--  * Effective permission = profile permissions + individual grants − individual denials.
--    A denial always wins. A full-access profile (Super Admin) is not limited by them.
--  * Employee records carry a record group; each profile lists the groups it may view/edit.
--  * Delegated administration is bounded by database functions used by both the policies
--    and the application, so the limits hold even if a handler is wrong.

-- ───────────────────────── Schema additions ─────────────────────────
create table permission_catalog (
  module text not null,
  action text not null,
  is_protected boolean not null default false, -- only a full-access administrator may grant these
  primary key (module, action)
);
insert into permission_catalog (module, action)
select m, a from unnest(array['employees','personnel','onboarding','wiki','documents','announcements','tasks','compliance','mortgage','finance','admin','audit','security','access']) m
cross join unnest(array['view','view_all','create','edit','approve','export','archive','delete','manage']) a;
update permission_catalog set is_protected = true where module in ('personnel','finance','admin','audit','security','access');
alter table role_permissions add constraint role_permissions_catalog_fk foreign key (module, action) references permission_catalog (module, action);

alter table roles
  add column is_active boolean not null default true,
  add column is_system boolean not null default false,
  add column full_access boolean not null default false,
  add column dashboard text not null default 'personal' check (dashboard in ('management','admin','personal')),
  add column employee_view_groups text[] not null default '{}',
  add column employee_edit_groups text[] not null default '{}',
  add column manageable_profiles text[] not null default '{}',
  add column created_by uuid references portal_users(id),
  add column version int not null default 1,
  add column updated_at timestamptz not null default now(),
  add constraint roles_groups_ck check (employee_view_groups <@ array['founder','admin','loan_officer','staff'] and employee_edit_groups <@ employee_view_groups);

create table user_permission_overrides (
  user_id uuid not null references portal_users(id),
  module text not null,
  action text not null,
  effect text not null check (effect in ('grant','deny')),
  reason text,
  created_by uuid references portal_users(id),
  created_at timestamptz not null default now(),
  primary key (user_id, module, action),
  foreign key (module, action) references permission_catalog (module, action)
);

-- Record group: who an employee record belongs to for access purposes (not a job title).
alter table employees add column record_group text not null default 'staff' check (record_group in ('founder','admin','loan_officer','staff'));
update employees set record_group = case job_category when 'management' then 'founder' when 'mlo' then 'loan_officer' when 'administration' then 'admin' else 'staff' end;

alter table folders add column access_action text not null default 'view' check (access_action in ('view','view_all'));
update folders set access_action = 'view_all' where access_module = 'mortgage'; -- loan documents are not general LO reading

-- Content classification: nothing is readable by everyone until it is classified as general.
alter table wiki_articles add column audience text not null default 'unclassified' check (audience in ('unclassified','general','management'));
update wiki_articles set audience = 'general' where status = 'published';

-- ───────────────────────── The four approved profiles ─────────────────────────
update roles set is_active = false, sort = sort + 20, name = name || ' (legacy, inactive)',
  description = 'Earlier development role kept for reference. Inactive: grants no access.'
where key not in ('super_admin','founder');

update roles set name = 'Super Admin', sort = 1, is_system = true, full_access = true, dashboard = 'management',
  description = 'Maximum functional permissions across the portal, including security profiles and permissions.',
  employee_view_groups = '{founder,admin,loan_officer,staff}', employee_edit_groups = '{founder,admin,loan_officer,staff}'
where key = 'super_admin';

update roles set name = 'Partner / Founder', sort = 2, is_system = true, dashboard = 'management',
  description = 'Founder and Admin profiles, Loan Officer professional information, management dashboards and approvals.',
  employee_view_groups = '{founder,admin,loan_officer,staff}'
where key = 'founder';

insert into roles (key, name, description, sort, is_system, dashboard, employee_view_groups, employee_edit_groups, manageable_profiles) values
 ('admin','Admin','Employee administration for Loan Officers: records, onboarding, licensing, training and documents.',3,true,'admin',
  '{admin,loan_officer,staff}','{loan_officer,staff}','{loan_officer}'),
 ('loan_officer','Loan Officer','Own profile, onboarding, licensing, training, tasks and assigned mortgage records only.',4,true,'personal','{}','{}','{}');

delete from role_permissions where role in ('super_admin','founder'); -- superseded draft matrix

create function pg_temp.grant4(r text, m text, acts text) returns void language sql as $$
  insert into role_permissions (role, module, action) select r, m, trim(a) from unnest(string_to_array(acts, ',')) a
$$;
-- Partner / Founder: read-only people information, management views and approvals. No security administration,
-- no confidential personnel records, no finance (grantable individually by a Super Admin).
select pg_temp.grant4('founder','employees','view'), pg_temp.grant4('founder','wiki','view,view_all,approve'),
  pg_temp.grant4('founder','documents','view,archive'), pg_temp.grant4('founder','announcements','view,create,approve'),
  pg_temp.grant4('founder','tasks','view,create,edit'), pg_temp.grant4('founder','compliance','view'),
  pg_temp.grant4('founder','mortgage','view,view_all');
-- Admin: employee administration. No confidential personnel records, finance, system configuration or audit by default.
select pg_temp.grant4('admin','employees','view,create,edit,archive,export'), pg_temp.grant4('admin','onboarding','view,edit,manage'),
  pg_temp.grant4('admin','compliance','view,create,edit,archive,export,manage'), pg_temp.grant4('admin','documents','view,create,edit'),
  pg_temp.grant4('admin','wiki','view,view_all,create,edit'), pg_temp.grant4('admin','announcements','view,create,edit'),
  pg_temp.grant4('admin','tasks','view,view_all,create,edit'), pg_temp.grant4('admin','access','view,edit');
-- Loan Officer: common resources plus own records.
select pg_temp.grant4('loan_officer','employees','view'), pg_temp.grant4('loan_officer','wiki','view'), pg_temp.grant4('loan_officer','documents','view'),
  pg_temp.grant4('loan_officer','announcements','view'), pg_temp.grant4('loan_officer','tasks','view,create,edit'),
  pg_temp.grant4('loan_officer','mortgage','view,create,edit');

-- ───────────────────────── Explicit mapping of existing synthetic accounts ─────────────────────────
-- Only these named synthetic accounts are mapped. Nothing is elevated automatically: every other
-- account on a legacy role is set to pending and has no access until an administrator assigns a profile.
update portal_users set role = 'admin', version = version + 1, updated_at = now()
where lower(email) in ('synthetic.opsadmin@key2nesthomeloans.com','synthetic.hradmin@key2nesthomeloans.com') and role in ('ops_admin','hr_admin');
update portal_users set role = 'loan_officer', version = version + 1, updated_at = now()
where lower(email) in ('synthetic.mlo@key2nesthomeloans.com','synthetic.mlo2@key2nesthomeloans.com') and role = 'mlo';
update portal_users set status = 'pending', version = version + 1, updated_at = now()
where status = 'active' and role in (select key from roles where not is_active);
update sessions set revoked_at = now() where revoked_at is null;

-- Workflow ownership follows the approved model: administration stages belong to the Admin profile.
update workflow_template_stages set owner_role = 'admin' where owner_role in ('hr_admin','it_admin','ops_admin','compliance_admin','finance_admin');
update onboarding_stages set owner_role = 'admin' where owner_role in ('hr_admin','it_admin','ops_admin','compliance_admin','finance_admin');
update tasks set assignee_role = 'admin' where assignee_role in ('hr_admin','it_admin','ops_admin','compliance_admin','finance_admin');

insert into audit_log (actor_label, action, entity_type, summary)
values ('migration 004', 'security.migrate', 'role', 'Moved to the approved four-profile security model; legacy roles deactivated; unmapped accounts set to pending');

-- ───────────────────────── Resolution functions ─────────────────────────
create or replace function app_active() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from portal_users u join roles r on r.key = u.role where u.id = app_uid() and u.status = 'active' and r.is_active)
$$;
create or replace function app_role() returns text language sql stable security definer set search_path = public as $$
  select u.role from portal_users u join roles r on r.key = u.role where u.id = app_uid() and u.status = 'active' and r.is_active
$$;
create or replace function app_emp() returns uuid language sql stable security definer set search_path = public as $$
  select u.employee_id from portal_users u join roles r on r.key = u.role where u.id = app_uid() and u.status = 'active' and r.is_active
$$;
create or replace function app_dept() returns text language sql stable security definer set search_path = public as $$
  select e.department from portal_users u join roles r on r.key = u.role join employees e on e.id = u.employee_id
  where u.id = app_uid() and u.status = 'active' and r.is_active
$$;
create or replace function app_full() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from portal_users u join roles r on r.key = u.role
                 where u.id = app_uid() and u.status = 'active' and r.is_active and r.full_access)
$$;

-- One definition of "does this user hold this permission", used for the caller and for previews.
create or replace function user_can(p_user uuid, m text, a text) returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from portal_users u join roles r on r.key = u.role
    where u.id = p_user and u.status = 'active' and r.is_active
      and exists (select 1 from permission_catalog c where c.module = m and c.action = a)
      and (r.full_access or (
        not exists (select 1 from user_permission_overrides o where o.user_id = u.id and o.module = m and o.action = a and o.effect = 'deny')
        and (exists (select 1 from role_permissions p where p.role = u.role and p.module = m and p.action = a)
          or exists (select 1 from user_permission_overrides o where o.user_id = u.id and o.module = m and o.action = a and o.effect = 'grant')))))
$$;
create or replace function app_can(m text, a text) returns boolean language sql stable security definer set search_path = public as $$
  select user_can(app_uid(), m, a)
$$;
create or replace function effective_permissions(p_user uuid) returns text[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(c.module || '.' || c.action order by c.module, c.action), '{}')
  from permission_catalog c where user_can(p_user, c.module, c.action)
$$;
-- A permission may be passed on only by someone who holds it, and protected permissions only by a full-access administrator.
create or replace function app_can_grant(m text, a text) returns boolean language sql stable security definer set search_path = public as $$
  select app_full() or (app_can(m, a) and exists (select 1 from permission_catalog c where c.module = m and c.action = a and not c.is_protected))
$$;

create or replace function app_sees_group(g text) returns boolean language sql stable security definer set search_path = public as $$
  select app_full() or (app_can('employees','view') and exists (
    select 1 from portal_users u join roles r on r.key = u.role where u.id = app_uid() and g = any(r.employee_view_groups)))
$$;
create or replace function app_edits_group(g text) returns boolean language sql stable security definer set search_path = public as $$
  select app_full() or exists (
    select 1 from portal_users u join roles r on r.key = u.role where u.id = app_uid() and u.status = 'active' and r.is_active and g = any(r.employee_edit_groups))
$$;
create or replace function app_can_see_employee(p_emp uuid) returns boolean language sql stable security definer set search_path = public as $$
  select app_active() and p_emp is not null and (p_emp = app_emp() or exists (select 1 from employees e where e.id = p_emp and app_sees_group(e.record_group)))
$$;
create or replace function app_can_see_user(p_user uuid) returns boolean language sql stable security definer set search_path = public as $$
  select app_active() and (p_user = app_uid() or app_full() or exists (
    select 1 from portal_users u where u.id = p_user
      and ((u.employee_id is not null and app_can_see_employee(u.employee_id)) or (u.employee_id is null and app_can('access','view')))))
$$;

-- Delegated authority over a profile: explicit delegation, or a custom profile that sits entirely
-- inside the caller's own grantable permissions and record scopes. Never the caller's own profile,
-- never a full-access profile.
create or replace function app_within_authority(p_profile text) returns boolean language plpgsql stable security definer set search_path = public as $$
declare me roles; x roles;
begin
  select r.* into me from portal_users u join roles r on r.key = u.role where u.id = app_uid() and u.status = 'active' and r.is_active;
  if not found then return false; end if;
  if me.full_access then return exists (select 1 from roles where key = p_profile); end if;
  select * into x from roles where key = p_profile;
  if not found or x.full_access or x.key = me.key then return false; end if;
  if x.key = any(me.manageable_profiles) then return true; end if;
  if x.is_system or x.manageable_profiles <> '{}' then return false; end if;
  if not (x.employee_view_groups <@ me.employee_view_groups and x.employee_edit_groups <@ me.employee_edit_groups) then return false; end if;
  return not exists (select 1 from role_permissions p where p.role = x.key and not app_can_grant(p.module, p.action));
end $$;
create or replace function app_profile_editable(p_profile text) returns boolean language sql stable security definer set search_path = public as $$
  select app_can('access','manage') and (app_full() or (app_within_authority(p_profile) and exists (select 1 from roles where key = p_profile and not is_system)))
$$;
create or replace function app_user_manageable(p_user uuid) returns boolean language sql stable security definer set search_path = public as $$
  select p_user is distinct from app_uid() and app_can_see_user(p_user)
    and exists (select 1 from portal_users u where u.id = p_user and app_within_authority(u.role))
$$;

create or replace function app_folder_visible(p_folder uuid) returns boolean language sql stable security definer set search_path = public as $$
  select app_can('documents','view') and exists (
    select 1 from folders f where f.id = p_folder and app_can(f.access_module, f.access_action)
      and not exists (select 1 from employees e where e.personnel_folder_id = f.id and not app_can_see_employee(e.id)))
$$;

-- Names for attribution: only people the caller is allowed to see.
create or replace view user_directory as
  select id, display_name, role, employee_id from portal_users where app_can_see_user(id);

-- ── Sign-in and session resolution ──
drop function auth_session_user(text);
create function auth_session_user(p_token_hash text)
returns table (session_id uuid, csrf_token text, user_id uuid, email text, display_name text, role text, role_name text,
               full_access boolean, dashboard text, employee_id uuid, permissions text[])
language plpgsql security definer set search_path = public as $$
begin
  return query
  with s as (
    update sessions set last_seen_at = now()
    where token_hash = p_token_hash and revoked_at is null and expires_at > now()
      and last_seen_at > now() - make_interval(mins => (select (value #>> '{}')::int from settings where key = 'session.idle_minutes'))
    returning id, sessions.csrf_token, sessions.user_id
  )
  select s.id, s.csrf_token, u.id, u.email, u.display_name, u.role, r.name, r.full_access, r.dashboard, u.employee_id, effective_permissions(u.id)
  from s join portal_users u on u.id = s.user_id join roles r on r.key = u.role
  where u.status = 'active' and r.is_active;
end $$;

drop function auth_find_user(text, text);
create function auth_find_user(p_sub text, p_email text)
returns table (id uuid, email text, status text, google_sub text)
language sql stable security definer set search_path = public as $$
  select u.id, u.email, case when u.status = 'active' and not r.is_active then 'no_active_profile' else u.status end, u.google_sub
  from portal_users u join roles r on r.key = u.role
  where (p_sub is not null and u.google_sub = p_sub) or lower(u.email) = lower(p_email)
  order by (u.google_sub = p_sub) desc nulls last
  limit 1
$$;

create or replace function auth_start_session(p_user uuid, p_sub text, p_token_hash text, p_csrf text, p_ip text, p_ua text)
returns uuid language plpgsql security definer set search_path = public as $$
declare sid uuid;
begin
  update portal_users u set last_login_at = now(), google_sub = coalesce(google_sub, p_sub)
  where u.id = p_user and u.status = 'active' and exists (select 1 from roles r where r.key = u.role and r.is_active);
  if not found then raise exception 'user not active'; end if;
  insert into sessions (token_hash, user_id, csrf_token, expires_at, ip, user_agent)
  values (p_token_hash, p_user, p_csrf, now() + make_interval(hours => (select (value #>> '{}')::int from settings where key = 'session.absolute_hours')), p_ip, p_ua)
  returning id into sid;
  return sid;
end $$;

-- ── Notifications to people the sender may not be able to see ──
create or replace function notify_permission_holders(m text, a text, p_title text, p_body text, p_href text) returns void
language sql security definer set search_path = public as $$
  insert into notifications (user_id, title, body, href)
  select u.id, p_title, p_body, p_href from portal_users u
  where app_active() and u.id is distinct from app_uid() and user_can(u.id, m, a)
$$;
create or replace function notify_audience(p_audience text, p_department text, p_title text, p_href text) returns void
language sql security definer set search_path = public as $$
  insert into notifications (user_id, title, href)
  select u.id, p_title, p_href from portal_users u join roles r on r.key = u.role left join employees e on e.id = u.employee_id
  where (app_can('announcements','approve') or app_can('announcements','edit')) and u.status = 'active' and r.is_active
    and (p_audience = 'company' or e.department = p_department)
$$;

-- Security history for one account or profile, for those allowed to administer it.
create or replace function access_history(p_type text, p_id text)
returns table (at timestamptz, actor_label text, action text, summary text, changes jsonb)
language plpgsql stable security definer set search_path = public as $$
begin
  if not (app_can('access','view') and (
       (p_type = 'role' and (app_full() or app_within_authority(p_id) or p_id = app_role()))
    or (p_type = 'portal_user' and app_can_see_user(p_id::uuid)))) then return; end if;
  return query select a.at, a.actor_label, a.action, a.summary, a.changes from audit_log a
    where a.entity_type = p_type and a.entity_id = p_id order by a.at desc, a.id desc limit 100;
end $$;

-- ───────────────────────── Guards (hold even if a handler is wrong) ─────────────────────────
create or replace function active_full_access_users(p_except uuid) returns int language sql stable security definer set search_path = public as $$
  select count(*)::int from portal_users u join roles r on r.key = u.role
  where u.status = 'active' and r.is_active and r.full_access and u.id is distinct from p_except
$$;

create or replace function guard_portal_user_change() returns trigger language plpgsql security definer set search_path = public as $$
declare old_full boolean; new_full boolean;
begin
  select full_access and is_active into old_full from roles where key = old.role;
  select full_access and is_active into new_full from roles where key = new.role;
  if app_uid() is not null and old.id = app_uid() and (new.role is distinct from old.role or new.status is distinct from old.status) then
    raise exception 'users cannot change their own security profile or status' using errcode = '42501';
  end if;
  if app_uid() is not null and not app_full() and new.role is distinct from old.role and (coalesce(old_full, false) or coalesce(new_full, false)
       or exists (select 1 from roles where key in (old.role, new.role) and full_access)) then
    raise exception 'only a Super Admin can assign or remove a full-access profile' using errcode = '42501';
  end if;
  if old.status = 'active' and coalesce(old_full, false) and (new.status <> 'active' or not coalesce(new_full, false))
     and active_full_access_users(old.id) = 0 then
    raise exception 'the last active Super Admin cannot be removed or deactivated' using errcode = '23514';
  end if;
  if new.status <> 'active' and old.status = 'active' then
    update sessions set revoked_at = now() where user_id = new.id and revoked_at is null;
  end if;
  return new;
end $$;

create or replace function guard_portal_user_insert() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null and not app_full() and exists (select 1 from roles where key = new.role and full_access) then
    raise exception 'only a Super Admin can assign a full-access profile' using errcode = '42501';
  end if;
  return new;
end $$;

create or replace function guard_profile_change() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' and new.key <> old.key then raise exception 'profile keys are permanent' using errcode = '23514'; end if;
  if app_uid() is not null and not app_full() then
    if new.full_access or new.is_system or new.manageable_profiles <> '{}'
       or (tg_op = 'UPDATE' and (old.full_access or old.is_system)) then
      raise exception 'only a Super Admin can change protected profile settings' using errcode = '42501';
    end if;
  end if;
  -- Restricting or deactivating a full-access profile must leave at least one active Super Admin elsewhere.
  if tg_op = 'UPDATE' and old.full_access and old.is_active and not (new.full_access and new.is_active)
     and not exists (select 1 from portal_users u join roles r on r.key = u.role
                     where u.status = 'active' and r.is_active and r.full_access and r.key <> old.key) then
    raise exception 'the last full-access profile cannot be deactivated or restricted' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger roles_guard before insert or update on roles for each row execute function guard_profile_change();

-- ───────────────────────── Grants and policies ─────────────────────────
alter table permission_catalog enable row level security;
alter table user_permission_overrides enable row level security;
grant select on permission_catalog to k2n_app;
grant select, insert, delete on user_permission_overrides to k2n_app;
grant select on user_directory to k2n_app;

create policy sel on permission_catalog for select using (app_active());
create policy sel on user_permission_overrides for select using (user_id = app_uid() or (app_can('access','view') and app_can_see_user(user_id)));
create policy ins on user_permission_overrides for insert with check (
  app_can('access','edit') and app_user_manageable(user_id) and created_by = app_uid()
  and not exists (select 1 from portal_users u join roles r on r.key = u.role where u.id = user_id and r.full_access)
  and (effect = 'deny' or app_can_grant(module, action)));
create policy del on user_permission_overrides for delete using (app_can('access','edit') and app_user_manageable(user_id));

-- Profiles and their permissions
drop policy sel on roles;
create policy sel on roles for select using (key = app_role() or app_can('access','view') or app_can('tasks','view_all'));
create policy ins on roles for insert with check (app_can('access','manage') and created_by = app_uid()
  and (app_full() or (employee_view_groups <@ (select r.employee_view_groups from roles r where r.key = app_role())
                      and employee_edit_groups <@ (select r.employee_edit_groups from roles r where r.key = app_role()))));
create policy upd on roles for update using (app_profile_editable(key))
  with check (app_full() or (employee_view_groups <@ (select r.employee_view_groups from roles r where r.key = app_role())
                             and employee_edit_groups <@ (select r.employee_edit_groups from roles r where r.key = app_role())));
grant update, insert on roles to k2n_app;

drop policy ins on role_permissions;
drop policy del on role_permissions;
create policy ins on role_permissions for insert with check (app_profile_editable(role) and app_can_grant(module, action));
create policy del on role_permissions for delete using (app_profile_editable(role));

drop policy sel on portal_users;
drop policy ins on portal_users;
drop policy upd on portal_users;
create policy sel on portal_users for select using (id = app_uid() or (app_can('access','view') and app_can_see_user(id)));
create policy ins on portal_users for insert with check (app_can('access','edit') and app_within_authority(role)
  and (employee_id is null and app_full() or app_can_see_employee(employee_id)));
create policy upd on portal_users for update using (app_can('access','edit') and app_user_manageable(id)) with check (app_within_authority(role));

-- Employees: own record always; other records only inside the profile's record groups.
drop policy sel on employees;
drop policy ins on employees;
drop policy upd on employees;
create policy sel on employees for select using (id = app_emp() or app_sees_group(record_group));
create policy ins on employees for insert with check (app_can('employees','create') and app_edits_group(record_group));
create policy upd on employees for update using (app_can('employees','edit') and app_edits_group(record_group))
  with check (app_edits_group(record_group));

drop policy sel on personnel_records;
drop policy upd on personnel_records;
create policy sel on personnel_records for select using (employee_id = app_emp() or (app_can('personnel','view') and app_can_see_employee(employee_id)));
create policy upd on personnel_records for update using (app_can('personnel','edit') and app_can_see_employee(employee_id)) with check (true);

drop policy sel on employee_system_access;
drop policy ins on employee_system_access;
drop policy upd on employee_system_access;
create policy sel on employee_system_access for select using (employee_id = app_emp() or ((app_can('employees','edit') or app_can('security','view')) and app_can_see_employee(employee_id)));
create policy ins on employee_system_access for insert with check (app_can('employees','edit') and app_can_see_employee(employee_id));
create policy upd on employee_system_access for update using (app_can('employees','edit') and app_can_see_employee(employee_id)) with check (app_can_see_employee(employee_id));

drop policy sel on audit_log;
create policy sel on audit_log for select using (app_can('audit','view')
  or (entity_type = 'employee' and app_can('employees','edit') and entity_id ~ '^[0-9a-f-]{36}$' and app_can_see_employee(entity_id::uuid)));

drop policy sel on folders;
create policy sel on folders for select using (app_folder_visible(id));

drop policy sel on onboarding_instances;
drop policy sel on onboarding_stages;
drop policy upd on onboarding_stages;
create policy sel on onboarding_stages for select using (employee_id = app_emp()
  or ((app_can('onboarding','view') or owner_role = app_role()) and app_can_see_employee(employee_id)));
create policy upd on onboarding_stages for update using ((app_can('onboarding','edit') or owner_role = app_role()) and app_can_see_employee(employee_id)) with check (true);
create policy sel on onboarding_instances for select using (employee_id = app_emp()
  or (app_can_see_employee(employee_id) and (app_can('onboarding','view') or exists (select 1 from onboarding_stages s where s.instance_id = onboarding_instances.id))));

drop policy sel on tasks;
drop policy upd on tasks;
create policy sel on tasks for select using (app_can('tasks','view') and (
  assignee_user_id = app_uid() or created_by = app_uid() or assignee_role = app_role()
  or (app_can('tasks','view_all') and (related_employee_id is null or app_can_see_employee(related_employee_id))
      and (assignee_user_id is null or app_can_see_user(assignee_user_id)))));
create policy upd on tasks for update using (
  (app_can('tasks','edit') and (assignee_user_id = app_uid() or created_by = app_uid() or assignee_role = app_role()
     or (app_can('tasks','view_all') and (related_employee_id is null or app_can_see_employee(related_employee_id))
         and (assignee_user_id is null or app_can_see_user(assignee_user_id)))))
  or (source_type = 'onboarding_stage' and app_can('onboarding','edit') and app_can_see_employee(related_employee_id)))
  with check (true);

drop policy sel on wiki_articles;
create policy sel on wiki_articles for select using (app_can('wiki','view') and (
  (status = 'published' and (audience = 'general' or (audience = 'management' and app_can('wiki','view_all'))))
  or app_can('wiki','edit') or app_can('wiki','approve') or owner_id = app_uid()));

drop policy sel on mlo_licences;
drop policy ins on mlo_licences;
drop policy upd on mlo_licences;
create policy sel on mlo_licences for select using (employee_id = app_emp() or (app_can('compliance','view') and app_can_see_employee(employee_id)));
create policy ins on mlo_licences for insert with check (app_can('compliance','create') and app_can_see_employee(employee_id));
create policy upd on mlo_licences for update using (app_can('compliance','edit') and app_can_see_employee(employee_id)) with check (app_can_see_employee(employee_id));

drop policy sel on training_records;
drop policy ins on training_records;
drop policy upd on training_records;
create policy sel on training_records for select using (employee_id = app_emp() or (app_can('compliance','view') and app_can_see_employee(employee_id)));
create policy ins on training_records for insert with check ((app_can('compliance','create') or app_can('employees','create')) and app_can_see_employee(employee_id));
create policy upd on training_records for update using (app_can('compliance','edit') and app_can_see_employee(employee_id)) with check (app_can_see_employee(employee_id));

drop policy sel on compensation_records;
create policy sel on compensation_records for select using (app_can('finance','view') and app_can_see_employee(employee_id));

drop policy sel on devices;
create policy sel on devices for select using (assigned_employee_id = app_emp() or app_can('security','view'));

-- Task history follows exactly the task's own visibility.
create or replace function task_history(p_task uuid) returns table (at timestamptz, actor_label text, summary text)
language plpgsql stable security definer set search_path = public as $$
declare visible boolean;
begin
  select exists (select 1 from tasks t where t.id = p_task and app_can('tasks','view') and (
    t.assignee_user_id = app_uid() or t.created_by = app_uid() or t.assignee_role = app_role()
    or (app_can('tasks','view_all') and (t.related_employee_id is null or app_can_see_employee(t.related_employee_id))
        and (t.assignee_user_id is null or app_can_see_user(t.assignee_user_id))))) into visible;
  if not visible then return; end if;
  return query select a.at, a.actor_label, a.summary from audit_log a
    where a.entity_type = 'task' and a.entity_id = p_task::text order by a.at desc limit 50;
end $$;

-- Archiving is applied by the approver, who needs documents.archive rather than documents.edit.
drop policy upd on documents;
create policy upd on documents for update using ((app_can('documents','edit') or app_can('documents','archive')) and exists (select 1 from folders f where f.id = folder_id))
  with check (exists (select 1 from folders f where f.id = folder_id));
