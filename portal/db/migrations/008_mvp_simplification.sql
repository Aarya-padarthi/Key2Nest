-- Minimum-viable-product refinement. Non-destructive: columns are only added or relaxed, existing
-- records, workflows in progress and their history are untouched.

-- Department is no longer entered on employee forms (stored values are kept).
alter table employees alter column department drop not null;

-- Sponsorship approval date per state (onboarding SOP, step 1B).
alter table mlo_licences add column sponsorship_approved_on date;

-- A security profile may be SUGGESTED from the employee type when portal access is enabled.
-- It is only a pre-selection: access is still granted explicitly, and a full-access profile can never be suggested.
alter table employee_types add column suggested_profile text references roles(key);
update employee_types set suggested_profile = key where key in ('founder','admin','loan_officer');
create or replace function guard_employee_type() returns trigger language plpgsql as $$
begin
  if new.suggested_profile is not null and exists (select 1 from roles where key = new.suggested_profile and full_access) then
    raise exception 'a full-access profile cannot be suggested from an employee type' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger employee_types_guard before insert or update on employee_types for each row execute function guard_employee_type();

-- Named step owners, independent of security profiles, and the tracker's "Cleared" milestone.
alter table workflow_template_stages add column owner_label text, add column in_cleared boolean not null default false;
alter table onboarding_stages add column owner_label text, add column in_cleared boolean not null default false;

-- "Waiting" (on the MLO, a lender or NMLS) joins the step statuses used by the onboarding tracker.
do $$
declare c text;
begin
  for c in select conname from pg_constraint where conrelid = 'onboarding_stages'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%status%' loop
    execute format('alter table onboarding_stages drop constraint %I', c);
  end loop;
end $$;
alter table onboarding_stages add constraint onboarding_stages_status_check
  check (status in ('blocked','ready','in_progress','waiting','completed','exception','skipped'));

-- ── MLO onboarding template from the company SOP (v0.1, DRAFT — not approved policy) ──
-- Step names, order, dependencies and "done when" lines follow the SOP. Owner labels are role
-- descriptions; the named individuals are entered in Workflow Configuration and stay in the database.
-- Open items in the SOP (document owner, approver, number of initial loans, funding steps, target
-- days to clear) are NOT filled in here.
with t as (
  insert into workflow_templates (kind, name, applies_to, applies_to_types, config_status, is_active)
  values ('onboarding', 'MLO Onboarding — SOP v0.1 (draft)', '{mlo}', '{loan_officer}', 'pending_configuration', true)
  returning id
)
insert into workflow_template_stages (template_id, stage_key, name, owner_role, owner_label, sort, depends_on, in_cleared, description, completion_criteria)
select t.id, s.* from t, (values
  ('s1a','1A · Company email','admin','Admin',10,'{}'::text[],true,
     null,'The email account is created, the sign-in details are issued, and the address is in the MLO group.'),
  ('s1b','1B · NMLS sponsorship','admin','Sponsoring partner / Admin',20,'{}',true,
     'Submitted is not approved. Do not give lender access or assign loans in a state until NMLS shows that state as approved.',
     'NMLS shows the sponsorship as approved for every state the MLO is licensed in.'),
  ('s2','2 · Welcome email and onboarding form','admin','Admin',30,'{}',true,
     'Ask for completion within 2 business days; follow up if there is no response.','The form is submitted and every answer is complete and checked.'),
  ('s3','3 · Contract signing','admin','Partners / Admin',40,'{}',true,
     'Ask the MLO to sign within 2 business days; resend and call if not signed.','DocuSign shows "Completed" for all signers.'),
  ('s4','4 · Google Drive folder','admin','Admin',50,'{}',true,
     'This folder holds personal documents. Share it only with the Admin team and partners.','The folder exists, sharing is restricted, and the signed contract is inside.'),
  ('s5a','5A · ARIVE access','admin','Admin',60,'{}',true,null,'The MLO has accepted the invitation and logged in to ARIVE.'),
  ('s5b','5B · Advantage access','admin','Admin',70,'{}',true,null,'The MLO has logged in to Advantage.'),
  ('s6','6 · Lender introductions','admin','Admin (named in the SOP)',80,'{s1b}',true,
     'Start when NMLS sponsorship is approved (1B). Follow up with any lender that has not replied after 3 business days.',
     'Every lender has been emailed, the walkthrough has happened, and access is confirmed for the priority lenders.'),
  ('s7','7 · Training','admin','Training team',90,'{s5a,s5b}',true,
     'Start when the MLO can log in to ARIVE and Advantage (5A and 5B).','The MLO has attended every scheduled session and the training team has confirmed it.'),
  ('s8','8 · Processor assignment','admin','Operations Lead',100,'{}',true,
     'Start when training is scheduled (Stage 7).','Both have been told in writing and the introduction call has happened.'),
  ('s9','9 · First loans support','admin','Assigned mentor',110,'{s1a,s1b,s2,s3,s4,s5a,s5b,s6,s7,s8}',false,
     'Start when Stages 1 to 8 are done and the MLO has their first loan. To be confirmed in the SOP: how many loans count as "initial".',
     'The MLO has completed the agreed number of supported loans and the mentor has confirmed it.'),
  ('s10','10 · Funding walkthrough','admin','Assigned mentor, with the processor',120,'{}',false,
     'Start when the MLO''s first loan is cleared to close. To be confirmed in the SOP: Key2Nest''s funding steps.',
     'The MLO''s first loan has been funded and the mentor has confirmed the walkthrough.')
) as s(stage_key, name, owner_role, owner_label, sort, depends_on, in_cleared, description, completion_criteria);

-- New Loan Officers follow the SOP template. Earlier templates stop applying to them but are kept,
-- and workflows already in progress continue with the steps they started with.
update workflow_templates set applies_to_types = array_remove(applies_to_types, 'loan_officer'), updated_at = now()
where kind = 'onboarding' and name <> 'MLO Onboarding — SOP v0.1 (draft)' and 'loan_officer' = any(applies_to_types);

-- One notification per workflow update instead of one per step.
create or replace function workflow_advance(p_instance uuid) returns text
language plpgsql security definer set search_path = public as $$
declare s record; v_kind text; v_emp uuid; v_code text; v_name text; v_closed text := null; v_roles text[] := '{}';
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
    if not s.owner_role = any(v_roles) then v_roles := v_roles || s.owner_role; end if;
  end loop;
  if v_roles <> '{}' then
    insert into notifications (user_id, title, body, href)
    select u.id, initcap(v_kind) || ' steps ready', v_name || ' (' || v_code || ')', '/onboarding/' || v_emp
    from portal_users u where u.role = any(v_roles) and u.status = 'active' and u.id is distinct from app_uid();
  end if;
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

-- An employee with no offboarding workflow can still be marked as having left, which revokes portal access.
create or replace function finish_offboarding(p_employee uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from onboarding_instances where employee_id = p_employee and kind = 'offboarding' and status = 'in_progress') then
    raise exception 'offboarding is still in progress' using errcode = '42501';
  end if;
  if not (exists (select 1 from onboarding_instances where employee_id = p_employee and kind = 'offboarding' and status = 'completed')
          or (app_can('employees','archive') and exists (select 1 from employees e where e.id = p_employee and app_edits_group(e.record_group)))) then
    raise exception 'not permitted' using errcode = '42501';
  end if;
  update employees set employment_status = 'inactive', version = version + 1, updated_at = now()
  where id = p_employee and employment_status <> 'inactive';
end $$;
