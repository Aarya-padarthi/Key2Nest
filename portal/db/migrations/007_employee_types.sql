-- Employee Type: a configurable classification of employee records, separate from Designation
-- (job title) and from Security Profile (portal permissions). Non-destructive: the existing
-- record_group values, job categories, reporting managers and all workflow history are kept.

create table employee_types (
  key text primary key check (key ~ '^[a-z][a-z0-9_]{1,40}$'),
  name text not null,
  description text not null default '',
  is_selectable boolean not null default true,          -- offered when creating or re-typing an employee
  is_system boolean not null default false,
  onboarding_not_required boolean not null default false, -- an explicit decision; never assumed
  sort int not null default 100,
  created_by uuid references portal_users(id),
  version int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index employee_types_name_uq on employee_types (lower(name));

insert into employee_types (key, name, description, is_selectable, is_system, sort) values
 ('founder','Partner / Founder','Partners and founders.',true,true,1),
 ('admin','Admin','Administrative staff.',true,true,2),
 ('loan_officer','Loan Officer','Mortgage loan originators.',true,true,3),
 ('staff','Other staff (legacy)','Records created before employee types were introduced. Not offered for new employees.',false,true,90);

-- The type list is now data, so the fixed lists in the earlier constraints give way to references.
do $$
declare c text;
begin
  for c in select conname from pg_constraint where conrelid = 'employees'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%record_group%' loop
    execute format('alter table employees drop constraint %I', c);
  end loop;
end $$;
alter table employees add constraint employees_type_fk foreign key (record_group) references employee_types(key);
alter table roles drop constraint roles_groups_ck;
alter table roles add constraint roles_groups_ck check (employee_edit_groups <@ employee_view_groups);

create or replace function guard_profile_types() returns trigger language plpgsql as $$
begin
  if exists (select 1 from unnest(new.employee_view_groups || new.employee_edit_groups) g where g not in (select key from employee_types)) then
    raise exception 'unknown employee type in profile scope' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger roles_types_guard before insert or update on roles for each row execute function guard_profile_types();

-- ── Onboarding and training applicability by Employee Type ──
-- Carried over from the job-category lists: MLO → Loan Officer; processor/finance/compliance/IT/other
-- → Other staff. Management and administration are deliberately NOT carried over: nothing is assigned
-- to Founders or Admins until those requirements are confirmed. The job-category lists are retained.
alter table workflow_templates add column applies_to_types text[] not null default '{}';
alter table training_requirements add column applies_to_types text[] not null default '{}';

create function pg_temp.types_from_categories(cats text[]) returns text[] language sql as $$
  select coalesce(array_agg(distinct x order by x), '{}') from (
    select case c when 'mlo' then 'loan_officer' when 'management' then null when 'administration' then null else 'staff' end as x
    from unnest(cats) c) m where x is not null
$$;
update workflow_templates set applies_to_types = pg_temp.types_from_categories(applies_to);
update training_requirements set applies_to_types = pg_temp.types_from_categories(applies_to);

-- Explicit onboarding state of a type: a workflow applies, a decision says none is required,
-- or it is unconfigured. Unconfigured is reported, never silently treated as "nothing to do".
create or replace function employee_type_onboarding_state(p_type text) returns text language sql stable security definer set search_path = public as $$
  select case
    when exists (select 1 from workflow_templates t where t.kind = 'onboarding' and t.is_active and p_type = any(t.applies_to_types)) then 'workflow'
    when (select onboarding_not_required from employee_types where key = p_type) then 'not_required'
    else 'unconfigured' end
$$;

alter table employee_types enable row level security;
grant select, insert, update on employee_types to k2n_app;
create policy sel on employee_types for select using (app_active());
create policy ins on employee_types for insert with check (app_can('access','manage') and not is_system and created_by = app_uid());
create policy upd on employee_types for update using (app_can('access','manage')) with check (app_can('access','manage'));
