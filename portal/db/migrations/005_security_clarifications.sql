-- Owner clarifications to the four-profile model. Non-destructive.
--  1. Partner / Founder: management-level financial information (summaries, reconciliation status).
--     Individual compensation records need finance.view_all (protected, separately authorised).
--  2. Editing records in a group a profile can only view (e.g. Admin → Admin) needs the protected
--     employees.manage permission, granted individually.
--  6. Individual document authorisation on top of folder-level authorisation.

-- ── 1. Finance: management level vs individual compensation ──
insert into role_permissions (role, module, action) values ('founder','finance','view') on conflict do nothing;
update folders set access_action = 'view_all' where path = '03_Finance_and_Accounting/MLO_Compensation';

drop policy sel on compensation_records;
create policy sel on compensation_records for select using (app_can('finance','view_all') and app_can_see_employee(employee_id));

-- Totals only: no employee, loan or record identifiers leave this function.
create or replace function finance_summary() returns table (dimension text, label text, records int, total_cents bigint)
language plpgsql stable security definer set search_path = public as $$
begin
  if not app_can('finance','view') then raise exception 'not permitted' using errcode = '42501'; end if;
  return query
    select 'payment_status', c.payment_status, count(*)::int, sum(c.amount_cents)::bigint from compensation_records c where c.archived_at is null group by 2
    union all select 'record_type', c.record_type, count(*)::int, sum(c.amount_cents)::bigint from compensation_records c where c.archived_at is null group by 2
    union all select 'period', c.period, count(*)::int, sum(c.amount_cents)::bigint from compensation_records c where c.archived_at is null group by 2
    order by 1, 2;
end $$;

-- ── 2. Delegated editing of viewable record groups ──
update permission_catalog set is_protected = true where module = 'employees' and action = 'manage';
create or replace function app_edits_group(g text) returns boolean language sql stable security definer set search_path = public as $$
  select app_full() or exists (
    select 1 from portal_users u join roles r on r.key = u.role
    where u.id = app_uid() and u.status = 'active' and r.is_active
      and (g = any(r.employee_edit_groups) or (g = any(r.employee_view_groups) and app_can('employees','manage'))))
$$;

-- ── 6. Individual document authorisation ──
insert into role_permissions (role, module, action) values ('admin','documents','manage') on conflict do nothing;

alter table documents add column restricted boolean not null default false; -- restricted: named people only, whatever the folder allows
create table document_access (
  document_id uuid not null references documents(id),
  user_id uuid not null references portal_users(id),
  effect text not null check (effect in ('grant','deny')),
  reason text,
  created_by uuid references portal_users(id),
  created_at timestamptz not null default now(),
  primary key (document_id, user_id)
);
alter table document_access enable row level security;
grant select, insert, delete on document_access to k2n_app;

-- Order of precedence: Super Admin → explicit denial → explicit grant → restricted flag → folder rules.
create or replace function app_doc_visible(p_id uuid, p_folder uuid, p_restricted boolean, p_created_by uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select app_active() and (
    app_full()
    or (app_can('documents','view')
        and not exists (select 1 from document_access a where a.document_id = p_id and a.user_id = app_uid() and a.effect = 'deny')
        and (exists (select 1 from document_access a where a.document_id = p_id and a.user_id = app_uid() and a.effect = 'grant')
             or (app_folder_visible(p_folder) and (not p_restricted or p_created_by = app_uid() or app_can('documents','manage'))))))
$$;
-- Whoever administers a document's individual access must be able to see it and hold documents.manage.
create or replace function app_doc_manageable(p_id uuid) returns boolean language sql stable security definer set search_path = public as $$
  select app_can('documents','manage') and exists (
    select 1 from documents d where d.id = p_id and app_doc_visible(d.id, d.folder_id, d.restricted, d.created_by) and app_folder_visible(d.folder_id))
$$;

drop policy sel on documents;
drop policy upd on documents;
create policy sel on documents for select using (app_doc_visible(id, folder_id, restricted, created_by));
-- An individual grant is read-only: changing a document still needs access to its folder.
create policy upd on documents for update using ((app_can('documents','edit') or app_can('documents','archive')) and app_folder_visible(folder_id)
    and app_doc_visible(id, folder_id, restricted, created_by))
  with check (app_folder_visible(folder_id));

create policy sel on document_access for select using (user_id = app_uid() or app_doc_manageable(document_id));
create policy ins on document_access for insert with check (app_doc_manageable(document_id) and created_by = app_uid() and app_can_see_user(user_id));
create policy del on document_access for delete using (app_doc_manageable(document_id));

-- Folder path for a document the caller may see through an individual grant (the folder itself may be hidden).
create or replace function doc_folder_path(p_doc uuid) returns text language sql stable security definer set search_path = public as $$
  select case when app_folder_visible(f.id) then f.path else 'Shared with you individually' end
  from documents d join folders f on f.id = d.folder_id
  where d.id = p_doc and app_doc_visible(d.id, d.folder_id, d.restricted, d.created_by)
$$;
