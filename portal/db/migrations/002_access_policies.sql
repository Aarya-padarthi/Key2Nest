-- Database-level access policies (defence in depth behind the server-side handlers).
-- The application connects as the non-owner role `k2n_app`. Every request runs in a
-- transaction that sets `app.user_id`; policies resolve the caller's role, status and
-- permissions from that id. A deactivated or unknown user resolves to no permissions.

create or replace function app_uid() returns uuid language sql stable as $$
  select nullif(current_setting('app.user_id', true), '')::uuid
$$;

create or replace function app_role() returns text language sql stable security definer set search_path = public as $$
  select role from portal_users where id = app_uid() and status = 'active'
$$;

create or replace function app_emp() returns uuid language sql stable security definer set search_path = public as $$
  select employee_id from portal_users where id = app_uid() and status = 'active'
$$;

create or replace function app_dept() returns text language sql stable security definer set search_path = public as $$
  select e.department from portal_users u join employees e on e.id = u.employee_id
  where u.id = app_uid() and u.status = 'active'
$$;

create or replace function app_active() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from portal_users where id = app_uid() and status = 'active')
$$;

create or replace function app_can(m text, a text) returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from portal_users u join role_permissions p on p.role = u.role
    where u.id = app_uid() and u.status = 'active' and p.module = m and p.action = a)
$$;

-- ── Pre-authentication helpers (the only path that reads users without a user context) ──
create or replace function auth_session_user(p_token_hash text)
returns table (session_id uuid, csrf_token text, user_id uuid, email text, display_name text, role text, employee_id uuid, permissions text[])
language plpgsql security definer set search_path = public as $$
begin
  return query
  with s as (
    update sessions set last_seen_at = now()
    where token_hash = p_token_hash and revoked_at is null and expires_at > now()
      and last_seen_at > now() - make_interval(mins => (select (value #>> '{}')::int from settings where key = 'session.idle_minutes'))
    returning id, sessions.csrf_token, sessions.user_id
  )
  select s.id, s.csrf_token, u.id, u.email, u.display_name, u.role, u.employee_id,
    coalesce((select array_agg(p.module || '.' || p.action) from role_permissions p where p.role = u.role), '{}')
  from s join portal_users u on u.id = s.user_id
  where u.status = 'active';
end $$;

create or replace function auth_find_user(p_sub text, p_email text)
returns table (id uuid, email text, status text, google_sub text)
language sql stable security definer set search_path = public as $$
  select u.id, u.email, u.status, u.google_sub from portal_users u
  where (p_sub is not null and u.google_sub = p_sub) or lower(u.email) = lower(p_email)
  order by (u.google_sub = p_sub) desc nulls last
  limit 1
$$;

create or replace function auth_start_session(p_user uuid, p_sub text, p_token_hash text, p_csrf text, p_ip text, p_ua text)
returns uuid language plpgsql security definer set search_path = public as $$
declare sid uuid;
begin
  update portal_users set last_login_at = now(), google_sub = coalesce(google_sub, p_sub)
  where id = p_user and status = 'active';
  if not found then raise exception 'user not active'; end if;
  insert into sessions (token_hash, user_id, csrf_token, expires_at, ip, user_agent)
  values (p_token_hash, p_user, p_csrf, now() + make_interval(hours => (select (value #>> '{}')::int from settings where key = 'session.absolute_hours')), p_ip, p_ua)
  returning id into sid;
  return sid;
end $$;

create or replace function auth_end_session(p_token_hash text) returns void
language sql security definer set search_path = public as $$
  update sessions set revoked_at = now() where token_hash = p_token_hash and revoked_at is null
$$;

create or replace function rate_limit_hit(p_bucket text, p_window_seconds int) returns int
language plpgsql security definer set search_path = public as $$
declare w timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds); n int;
begin
  delete from rate_limits where window_start < now() - interval '1 day';
  insert into rate_limits (bucket, window_start, hits) values (p_bucket, w, 1)
  on conflict (bucket, window_start) do update set hits = rate_limits.hits + 1
  returning hits into n;
  return n;
end $$;

-- ── Guards that hold even if a handler is wrong ──
create or replace function guard_portal_user_change() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if app_uid() is not null and old.id = app_uid()
     and (new.role is distinct from old.role or new.status is distinct from old.status) then
    raise exception 'users cannot change their own role or status' using errcode = '42501';
  end if;
  if (new.role is distinct from old.role) and (new.role = 'super_admin' or old.role = 'super_admin')
     and app_uid() is not null and coalesce(app_role(), '') <> 'super_admin' then
    raise exception 'only a super administrator can grant or remove the super administrator role' using errcode = '42501';
  end if;
  if new.status <> 'active' and old.status = 'active' then
    update sessions set revoked_at = now() where user_id = new.id and revoked_at is null;
  end if;
  return new;
end $$;
create trigger portal_users_guard before update on portal_users for each row execute function guard_portal_user_change();

create or replace function guard_portal_user_insert() returns trigger language plpgsql as $$
begin
  if new.role = 'super_admin' and app_uid() is not null and coalesce(app_role(), '') <> 'super_admin' then
    raise exception 'only a super administrator can grant the super administrator role' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger portal_users_insert_guard before insert on portal_users for each row execute function guard_portal_user_insert();

-- An employee who has left must not keep portal access, whoever completes the offboarding.
create or replace function revoke_access_on_inactive() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.employment_status = 'inactive' and old.employment_status <> 'inactive' then
    update portal_users set status = 'deactivated', version = version + 1, updated_at = now()
    where employee_id = new.id and status <> 'deactivated' and id is distinct from app_uid();
    update sessions set revoked_at = now() where revoked_at is null and user_id in (select id from portal_users where employee_id = new.id);
  end if;
  return new;
end $$;
create trigger employees_revoke_access after update on employees for each row execute function revoke_access_on_inactive();

-- ── Grants: the app role may never delete business records or alter the audit trail ──
do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' and tablename <> 'schema_migrations' loop
    execute format('alter table %I enable row level security', t);
    execute format('grant select, insert, update on %I to k2n_app', t);
  end loop;
end $$;
revoke update on audit_log from k2n_app;
revoke all on sessions, rate_limits from k2n_app;
grant delete on role_permissions, document_links, task_dependencies to k2n_app;
grant usage on all sequences in schema public to k2n_app;

-- Names only, for attributing work to people without exposing account details.
create view user_directory as select id, display_name, role, employee_id from portal_users where app_active();
grant select on user_directory to k2n_app;

-- ── Policies ──
-- Reference data
create policy sel on roles for select using (app_active());
create policy sel on role_permissions for select using (app_active());
create policy ins on role_permissions for insert with check (app_role() = 'super_admin' and app_can('admin','manage'));
create policy del on role_permissions for delete using (app_role() = 'super_admin' and app_can('admin','manage'));

create policy sel on portal_users for select using (id = app_uid() or app_can('admin','view'));
create policy ins on portal_users for insert with check (app_can('admin','manage'));
create policy upd on portal_users for update using (app_can('admin','manage')) with check (app_can('admin','manage'));

-- Employees: directory rows are visible to every active user; confidential rows are not.
create policy sel on employees for select using (app_can('employees','view'));
create policy ins on employees for insert with check (app_can('employees','create'));
create policy upd on employees for update using (app_can('employees','edit')) with check (app_can('employees','edit'));

create policy sel on personnel_records for select using (app_can('personnel','view') or employee_id = app_emp());
create policy ins on personnel_records for insert with check (app_can('employees','create'));
create policy upd on personnel_records for update using (app_can('personnel','edit')) with check (app_can('personnel','edit'));

create policy sel on employee_system_access for select using (app_can('employees','edit') or app_can('security','view') or employee_id = app_emp());
create policy ins on employee_system_access for insert with check (app_can('employees','edit'));
create policy upd on employee_system_access for update using (app_can('employees','edit')) with check (app_can('employees','edit'));

-- Audit: append-only; readable by auditors, plus employee history for those who manage employees.
create policy sel on audit_log for select using (app_can('audit','view') or (entity_type = 'employee' and app_can('employees','edit')));
create policy ins on audit_log for insert with check (true);

-- Documents: portal permission AND the folder's owning module must both allow access.
create policy sel on folders for select using (app_can('documents','view') and app_can(access_module,'view'));
create policy ins on folders for insert with check (not is_frozen and (app_can('employees','create') or app_can('documents','manage')));
create policy sel on documents for select using (exists (select 1 from folders f where f.id = folder_id));
create policy ins on documents for insert with check (app_can('documents','create') and exists (select 1 from folders f where f.id = folder_id));
create policy upd on documents for update using (app_can('documents','edit') and exists (select 1 from folders f where f.id = folder_id))
  with check (exists (select 1 from folders f where f.id = folder_id));
create policy sel on document_versions for select using (exists (select 1 from documents d where d.id = document_id));
create policy ins on document_versions for insert with check ((app_can('documents','create') or app_can('documents','edit')) and exists (select 1 from documents d where d.id = document_id));
create policy sel on document_links for select using (exists (select 1 from documents d where d.id = document_id));
create policy ins on document_links for insert with check (app_can('documents','edit') and exists (select 1 from documents d where d.id = document_id));
create policy del on document_links for delete using (app_can('documents','edit') and exists (select 1 from documents d where d.id = document_id));
create policy sel on archive_requests for select using (requested_by = app_uid() or app_can('documents','archive'));
create policy ins on archive_requests for insert with check (requested_by = app_uid() and app_can('documents','edit') and exists (select 1 from documents d where d.id = document_id));
create policy upd on archive_requests for update using (app_can('documents','archive')) with check (app_can('documents','archive'));

-- Workflows
create policy sel on workflow_templates for select using (app_active());
create policy ins on workflow_templates for insert with check (app_can('onboarding','manage'));
create policy upd on workflow_templates for update using (app_can('onboarding','manage')) with check (app_can('onboarding','manage'));
create policy sel on workflow_template_stages for select using (app_active());
create policy ins on workflow_template_stages for insert with check (app_can('onboarding','manage'));
create policy upd on workflow_template_stages for update using (app_can('onboarding','manage')) with check (app_can('onboarding','manage'));

create policy sel on onboarding_instances for select using (app_can('onboarding','view') or employee_id = app_emp() or exists (select 1 from onboarding_stages s where s.instance_id = onboarding_instances.id));
create policy ins on onboarding_instances for insert with check (app_can('onboarding','edit') or app_can('employees','create') or app_can('employees','edit'));
create policy upd on onboarding_instances for update using (app_can('onboarding','edit') or exists (select 1 from onboarding_stages s where s.instance_id = onboarding_instances.id)) with check (true);
create policy sel on onboarding_stages for select using (app_can('onboarding','view') or employee_id = app_emp() or owner_role = app_role());
create policy ins on onboarding_stages for insert with check (app_can('onboarding','edit') or app_can('employees','create') or app_can('employees','edit'));
create policy upd on onboarding_stages for update using (app_can('onboarding','edit') or owner_role = app_role()) with check (true);

-- Tasks: own, own-team (role) or created-by-me; everything only with view_all.
create policy sel on tasks for select using (
  app_can('tasks','view') and (app_can('tasks','view_all') or assignee_user_id = app_uid() or created_by = app_uid() or assignee_role = app_role()));
create policy ins on tasks for insert with check (app_can('tasks','create') or app_can('employees','create') or app_can('onboarding','edit') or app_can('employees','edit'));
create policy upd on tasks for update using (
  (app_can('tasks','edit') and (app_can('tasks','view_all') or assignee_user_id = app_uid() or created_by = app_uid() or assignee_role = app_role()))
  or (source_type = 'onboarding_stage' and app_can('onboarding','edit')))
  with check (true);
create policy sel on task_comments for select using (exists (select 1 from tasks t where t.id = task_id));
create policy ins on task_comments for insert with check (author_id = app_uid() and exists (select 1 from tasks t where t.id = task_id));
create policy sel on task_dependencies for select using (exists (select 1 from tasks t where t.id = task_id));
create policy ins on task_dependencies for insert with check (app_can('tasks','edit') and exists (select 1 from tasks t where t.id = task_id));
create policy del on task_dependencies for delete using (app_can('tasks','edit') and exists (select 1 from tasks t where t.id = task_id));

-- Wiki: only published content for ordinary readers.
create policy sel on wiki_articles for select using (
  app_can('wiki','view') and (status = 'published' or app_can('wiki','edit') or app_can('wiki','approve') or owner_id = app_uid()));
create policy ins on wiki_articles for insert with check (app_can('wiki','create') and status = 'draft');
create policy upd on wiki_articles for update using (app_can('wiki','edit') or app_can('wiki','approve')) with check (true);
create policy sel on wiki_versions for select using (app_can('wiki','edit') or app_can('wiki','approve'));
create policy ins on wiki_versions for insert with check (app_can('wiki','create') or app_can('wiki','edit') or app_can('wiki','approve'));
create policy sel on wiki_feedback for select using (created_by = app_uid() or app_can('wiki','edit'));
create policy ins on wiki_feedback for insert with check (created_by = app_uid() and exists (select 1 from wiki_articles a where a.id = article_id));
create policy upd on wiki_feedback for update using (app_can('wiki','edit')) with check (true);

-- Announcements
create policy sel on announcements for select using (
  app_can('announcements','view') and (
    app_can('announcements','edit') or app_can('announcements','approve') or created_by = app_uid()
    or ((status = 'published' or (status = 'scheduled' and publish_at <= now()))
        and (audience = 'company' or audience_department = app_dept()))));
create policy ins on announcements for insert with check (app_can('announcements','create') and status = 'draft' and created_by = app_uid());
create policy upd on announcements for update using (app_can('announcements','edit') or app_can('announcements','approve')) with check (true);
create policy sel on announcement_acks for select using (user_id = app_uid() or app_can('announcements','edit'));
create policy ins on announcement_acks for insert with check (user_id = app_uid() and exists (select 1 from announcements a where a.id = announcement_id));

create policy sel on notifications for select using (user_id = app_uid());
create policy ins on notifications for insert with check (app_active());
create policy upd on notifications for update using (user_id = app_uid()) with check (user_id = app_uid());
create policy sel on outbox for select using (app_can('admin','view'));
create policy ins on outbox for insert with check (app_active());
create policy upd on outbox for update using (app_can('admin','edit')) with check (true);

-- Compliance: company records need compliance.view; individuals always see their own.
create policy sel on company_licences for select using (app_can('compliance','view'));
create policy ins on company_licences for insert with check (app_can('compliance','create'));
create policy upd on company_licences for update using (app_can('compliance','edit')) with check (true);
create policy sel on mlo_licences for select using (app_can('compliance','view') or employee_id = app_emp());
create policy ins on mlo_licences for insert with check (app_can('compliance','create'));
create policy upd on mlo_licences for update using (app_can('compliance','edit')) with check (true);
create policy sel on training_requirements for select using (app_active());
create policy ins on training_requirements for insert with check (app_can('compliance','manage'));
create policy upd on training_requirements for update using (app_can('compliance','manage')) with check (true);
create policy sel on training_records for select using (app_can('compliance','view') or employee_id = app_emp());
create policy ins on training_records for insert with check (app_can('compliance','create') or app_can('employees','create'));
create policy upd on training_records for update using (app_can('compliance','edit')) with check (true);
create policy sel on compliance_exceptions for select using (app_can('compliance','view'));
create policy ins on compliance_exceptions for insert with check (app_can('compliance','create'));
create policy upd on compliance_exceptions for update using (app_can('compliance','edit')) with check (true);

-- Mortgage operations: MLOs and processors see only records assigned to them.
create policy sel on lenders for select using (app_can('mortgage','view'));
create policy ins on lenders for insert with check (app_can('mortgage','view_all') and app_can('mortgage','create'));
create policy upd on lenders for update using (app_can('mortgage','view_all') and app_can('mortgage','edit')) with check (true);
create policy sel on leads for select using (app_can('mortgage','view') and (app_can('mortgage','view_all') or assigned_mlo_id = app_emp()));
create policy ins on leads for insert with check (app_can('mortgage','create') and (app_can('mortgage','view_all') or assigned_mlo_id = app_emp()));
create policy upd on leads for update using (app_can('mortgage','edit') and (app_can('mortgage','view_all') or assigned_mlo_id = app_emp()))
  with check (app_can('mortgage','view_all') or assigned_mlo_id = app_emp());
create policy sel on loans for select using (app_can('mortgage','view') and (app_can('mortgage','view_all') or assigned_mlo_id = app_emp() or processor_id = app_emp()));
create policy ins on loans for insert with check (app_can('mortgage','create') and (app_can('mortgage','view_all') or assigned_mlo_id = app_emp()));
create policy upd on loans for update using (app_can('mortgage','edit') and (app_can('mortgage','view_all') or assigned_mlo_id = app_emp() or processor_id = app_emp()))
  with check (app_can('mortgage','view_all') or assigned_mlo_id = app_emp() or processor_id = app_emp());

-- Finance: restricted to explicit finance permissions.
create policy sel on compensation_records for select using (app_can('finance','view'));
create policy ins on compensation_records for insert with check (app_can('finance','create'));
create policy upd on compensation_records for update using (app_can('finance','edit')) with check (true);
create policy sel on reconciliation_items for select using (app_can('finance','view'));
create policy ins on reconciliation_items for insert with check (app_can('finance','create'));
create policy upd on reconciliation_items for update using (app_can('finance','edit')) with check (true);

-- Administration & security
create policy sel on settings for select using (app_active());
create policy upd on settings for update using (app_can('admin','manage')) with check (true);
create policy sel on integrations for select using (app_can('admin','view'));
create policy upd on integrations for update using (app_can('admin','manage')) with check (true);
create policy sel on devices for select using (app_can('security','view') or assigned_employee_id = app_emp());
create policy ins on devices for insert with check (app_can('security','create'));
create policy upd on devices for update using (app_can('security','edit')) with check (true);
create policy sel on security_exceptions for select using (app_can('security','view'));
create policy ins on security_exceptions for insert with check (app_can('security','create'));
create policy upd on security_exceptions for update using (app_can('security','edit')) with check (true);
create policy sel on backup_records for select using (app_can('security','view'));
create policy ins on backup_records for insert with check (app_can('security','create'));
create policy upd on backup_records for update using (app_can('security','edit')) with check (true);

-- Closing an offboarding marks the employee inactive (which revokes portal access via the trigger above).
create or replace function finish_offboarding(p_employee uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from onboarding_instances where employee_id = p_employee and kind = 'offboarding' and status = 'completed') then
    raise exception 'offboarding is not complete' using errcode = '42501';
  end if;
  update employees set employment_status = 'inactive', version = version + 1, updated_at = now()
  where id = p_employee and employment_status <> 'inactive';
end $$;

-- Resolves a frozen folder by path regardless of the caller's folder visibility (returns only id and path).
create or replace function folders_ref(p_path text) returns table (id uuid, path text)
language sql stable security definer set search_path = public as $$
  select f.id, f.path from folders f where f.path = p_path and app_active()
$$;

-- The employee record is authoritative for name and work email; the portal account follows it.
create or replace function sync_portal_user_from_employee(p_employee uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not (app_can('employees','edit')) then raise exception 'not permitted' using errcode = '42501'; end if;
  update portal_users u set display_name = e.first_name || ' ' || e.last_name, email = lower(e.work_email), updated_at = now()
  from employees e where e.id = p_employee and u.employee_id = e.id
    and (u.display_name <> e.first_name || ' ' || e.last_name or lower(u.email) <> lower(e.work_email));
end $$;

-- Task history is readable by anyone who can see the task itself.
create or replace function task_history(p_task uuid) returns table (at timestamptz, actor_label text, summary text)
language plpgsql stable security definer set search_path = public as $$
declare visible boolean;
begin
  select exists (select 1 from tasks t where t.id = p_task and app_can('tasks','view')
    and (app_can('tasks','view_all') or t.assignee_user_id = app_uid() or t.created_by = app_uid() or t.assignee_role = app_role())) into visible;
  if not visible then return; end if;
  return query select a.at, a.actor_label, a.summary from audit_log a
    where a.entity_type = 'task' and a.entity_id = p_task::text order by a.at desc limit 50;
end $$;

create or replace function integration_status(p_key text) returns text
language sql stable security definer set search_path = public as $$
  select status from integrations where key = p_key and app_active()
$$;

create or replace function latest_migration() returns text
language sql stable security definer set search_path = public as $$
  select max(name) from schema_migrations where app_can('admin','view')
$$;
create or replace function active_session_count() returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from sessions where app_can('admin','view') and revoked_at is null and expires_at > now()
$$;

-- Workflow progression: derived state, so it runs with definer rights after checking that the
-- caller is entitled to act on this workflow.
create or replace function workflow_advance(p_instance uuid) returns text
language plpgsql security definer set search_path = public as $$
declare s record; v_kind text; v_emp uuid; v_code text; v_name text; v_closed text := null;
begin
  if not (app_can('onboarding','edit') or app_can('employees','create') or app_can('employees','archive')
          or exists (select 1 from onboarding_stages where instance_id = p_instance and owner_role = app_role())) then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  select i.kind, e.id, e.employee_code, e.first_name || ' ' || e.last_name into v_kind, v_emp, v_code, v_name
  from onboarding_instances i join employees e on e.id = i.employee_id where i.id = p_instance for update of i;
  for s in
    select st.* from onboarding_stages st where st.instance_id = p_instance and st.status = 'blocked'
      and not exists (select 1 from unnest(st.depends_on) d
                      where not exists (select 1 from onboarding_stages x where x.instance_id = p_instance and x.stage_key = d and x.status in ('completed','skipped')))
    order by st.sort
  loop
    update onboarding_stages set status = 'ready', version = version + 1, updated_at = now() where id = s.id;
    insert into tasks (title, description, assignee_role, module, source_type, source_id, related_employee_id, due_date, created_by)
    values (initcap(v_kind) || ': ' || s.name || ' — ' || v_name || ' (' || v_code || ')', 'Generated automatically from the ' || v_kind || ' workflow.',
            s.owner_role, 'onboarding', 'onboarding_stage', s.id, v_emp, s.due_date, app_uid())
    on conflict (source_type, source_id) where source_type is not null do nothing;
    insert into notifications (user_id, title, body, href)
    select u.id, 'New ' || v_kind || ' task: ' || s.name, v_name || ' (' || v_code || ')', '/onboarding/' || v_emp
    from portal_users u where u.role = s.owner_role and u.status = 'active';
  end loop;
  if exists (select 1 from onboarding_stages where instance_id = p_instance)
     and not exists (select 1 from onboarding_stages where instance_id = p_instance and status not in ('completed','skipped')) then
    update onboarding_instances set status = 'completed', completed_at = now() where id = p_instance and status = 'in_progress';
    if found then
      v_closed := v_kind;
      if v_kind = 'offboarding' then perform finish_offboarding(v_emp); end if;
    end if;
  end if;
  return v_closed;
end $$;
