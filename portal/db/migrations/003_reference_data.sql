-- Reference data required in every environment: roles, the default permission matrix
-- (ASSUMPTION — to be validated by Key2Nest management), the frozen Shared Drive
-- hierarchy, configuration defaults and the integration register.

insert into roles (key, name, description, sort) values
 ('founder','Founder / Management','Company oversight, approvals and reporting',1),
 ('super_admin','Super Administrator','Portal configuration, roles and permissions',2),
 ('it_admin','IT Administrator','Portal users, devices and security administration',3),
 ('ops_admin','Operations Administrator','Day-to-day administration and mortgage operations support',4),
 ('hr_admin','HR / Onboarding Administrator','Employee records, onboarding and offboarding',5),
 ('compliance_admin','Compliance Administrator','Licensing, training and compliance records',6),
 ('finance_admin','Finance Administrator','Compensation, reconciliation and accounting records',7),
 ('mlo','Mortgage Loan Originator','Own leads, loans, licences and tasks',8),
 ('processor','Processor','Assigned loans and tasks',9),
 ('employee','Employee','Directory, knowledge hub, announcements and own tasks',10),
 ('read_only','Authorized Read-Only User','Read-only access to general company information',11);

create function pg_temp.g(r text, m text, acts text) returns void language sql as $$
  insert into role_permissions (role, module, action) select r, m, trim(a) from unnest(string_to_array(acts, ',')) a
$$;

select pg_temp.g('founder','employees','view,export'), pg_temp.g('founder','personnel','view'), pg_temp.g('founder','onboarding','view'),
  pg_temp.g('founder','wiki','view,create,edit,approve'), pg_temp.g('founder','documents','view,create,edit,archive'),
  pg_temp.g('founder','announcements','view,create,edit,approve'), pg_temp.g('founder','tasks','view,view_all,create,edit'),
  pg_temp.g('founder','compliance','view,export'), pg_temp.g('founder','mortgage','view,view_all'),
  pg_temp.g('founder','finance','view,approve,export'), pg_temp.g('founder','admin','view'), pg_temp.g('founder','audit','view'),
  pg_temp.g('founder','security','view');

-- Super administrators run the portal but are deliberately not given finance, personnel or loan data by default.
select pg_temp.g('super_admin','employees','view,create,edit,archive,export'), pg_temp.g('super_admin','onboarding','view,edit,manage'),
  pg_temp.g('super_admin','wiki','view,create,edit,approve,archive'), pg_temp.g('super_admin','documents','view,create,edit,archive,manage'),
  pg_temp.g('super_admin','announcements','view,create,edit,approve,archive'), pg_temp.g('super_admin','tasks','view,view_all,create,edit,archive'),
  pg_temp.g('super_admin','compliance','view'), pg_temp.g('super_admin','admin','view,edit,manage'),
  pg_temp.g('super_admin','audit','view,export'), pg_temp.g('super_admin','security','view,create,edit,archive');

select pg_temp.g('it_admin','employees','view'), pg_temp.g('it_admin','wiki','view,create,edit'), pg_temp.g('it_admin','documents','view'),
  pg_temp.g('it_admin','announcements','view,create'), pg_temp.g('it_admin','tasks','view,create,edit'),
  pg_temp.g('it_admin','admin','view,edit,manage'), pg_temp.g('it_admin','audit','view'),
  pg_temp.g('it_admin','security','view,create,edit,archive');

select pg_temp.g('ops_admin','employees','view,create,edit,export'), pg_temp.g('ops_admin','onboarding','view,edit'),
  pg_temp.g('ops_admin','wiki','view,create,edit'), pg_temp.g('ops_admin','documents','view,create,edit'),
  pg_temp.g('ops_admin','announcements','view,create,edit'), pg_temp.g('ops_admin','tasks','view,view_all,create,edit'),
  pg_temp.g('ops_admin','compliance','view'), pg_temp.g('ops_admin','mortgage','view,view_all,create,edit,archive');

select pg_temp.g('hr_admin','employees','view,create,edit,archive,export'), pg_temp.g('hr_admin','personnel','view,edit'),
  pg_temp.g('hr_admin','onboarding','view,edit,manage'), pg_temp.g('hr_admin','wiki','view,create,edit'),
  pg_temp.g('hr_admin','documents','view,create,edit'), pg_temp.g('hr_admin','announcements','view,create,edit'),
  pg_temp.g('hr_admin','tasks','view,view_all,create,edit'), pg_temp.g('hr_admin','compliance','view');

select pg_temp.g('compliance_admin','employees','view'), pg_temp.g('compliance_admin','onboarding','view'),
  pg_temp.g('compliance_admin','wiki','view,create,edit,approve'), pg_temp.g('compliance_admin','documents','view,create,edit,archive'),
  pg_temp.g('compliance_admin','announcements','view,create'), pg_temp.g('compliance_admin','tasks','view,create,edit'),
  pg_temp.g('compliance_admin','compliance','view,create,edit,archive,export,manage'), pg_temp.g('compliance_admin','audit','view'),
  pg_temp.g('compliance_admin','mortgage','view,view_all');

select pg_temp.g('finance_admin','employees','view'), pg_temp.g('finance_admin','wiki','view'),
  pg_temp.g('finance_admin','documents','view,create,edit'), pg_temp.g('finance_admin','announcements','view'),
  pg_temp.g('finance_admin','tasks','view,create,edit'), pg_temp.g('finance_admin','finance','view,create,edit,archive,export'),
  pg_temp.g('finance_admin','mortgage','view,view_all');

select pg_temp.g('mlo','employees','view'), pg_temp.g('mlo','wiki','view'), pg_temp.g('mlo','documents','view'),
  pg_temp.g('mlo','announcements','view'), pg_temp.g('mlo','tasks','view,create,edit'), pg_temp.g('mlo','mortgage','view,create,edit');
select pg_temp.g('processor','employees','view'), pg_temp.g('processor','wiki','view'), pg_temp.g('processor','documents','view'),
  pg_temp.g('processor','announcements','view'), pg_temp.g('processor','tasks','view,create,edit'), pg_temp.g('processor','mortgage','view,edit');
select pg_temp.g('employee','employees','view'), pg_temp.g('employee','wiki','view'), pg_temp.g('employee','documents','view'),
  pg_temp.g('employee','announcements','view'), pg_temp.g('employee','tasks','view,create,edit');
select pg_temp.g('read_only','employees','view'), pg_temp.g('read_only','wiki','view'), pg_temp.g('read_only','documents','view'),
  pg_temp.g('read_only','announcements','view'), pg_temp.g('read_only','tasks','view');

-- Frozen Shared Drive hierarchy. `access_module` names the permission module that owns the folder.
create function pg_temp.f(p text, m text) returns void language sql as $$
  insert into folders (parent_id, name, path, access_module, is_frozen)
  select (select id from folders where path = nullif(regexp_replace(p, '/[^/]+$', ''), p)),
         regexp_replace(p, '^.*/', ''), p, m, true
$$;
select pg_temp.f('01_People_and_Onboarding','documents');
select pg_temp.f('01_People_and_Onboarding/Onboarding','onboarding'), pg_temp.f('01_People_and_Onboarding/Personnel_Records','personnel'),
       pg_temp.f('01_People_and_Onboarding/Team_Culture','documents');
select pg_temp.f('02_Mortgage_Operations','mortgage');
select pg_temp.f('02_Mortgage_Operations/Correspondent_Lending','mortgage'), pg_temp.f('02_Mortgage_Operations/Loan_Archive','mortgage');
select pg_temp.f('03_Finance_and_Accounting','finance');
select pg_temp.f('03_Finance_and_Accounting/MLO_Compensation','finance'), pg_temp.f('03_Finance_and_Accounting/Accounting_Records','finance'),
       pg_temp.f('03_Finance_and_Accounting/Wire_Reconciliation','finance'), pg_temp.f('03_Finance_and_Accounting/MCR_Reconciliation','finance'),
       pg_temp.f('03_Finance_and_Accounting/Fees_and_Pricing','finance');
select pg_temp.f('04_Compliance_and_Licensing','compliance');
select pg_temp.f('04_Compliance_and_Licensing/BSA_AML','compliance'), pg_temp.f('04_Compliance_and_Licensing/Lender_Audit_Files','compliance'),
       pg_temp.f('04_Compliance_and_Licensing/Licensing','compliance');
select pg_temp.f('05_Business_Resources','documents');
select pg_temp.f('05_Business_Resources/Policies','documents'), pg_temp.f('05_Business_Resources/Contacts','documents'),
       pg_temp.f('05_Business_Resources/Brand_Assets','documents'), pg_temp.f('05_Business_Resources/Lender_Reference','documents'),
       pg_temp.f('05_Business_Resources/Warehouse_Lenders','documents');
select pg_temp.f('05_Business_Resources/Warehouse_Lenders/First_Funding','documents'), pg_temp.f('05_Business_Resources/Warehouse_Lenders/Primis','documents');
select pg_temp.f('06_Management_and_Administration','admin');
select pg_temp.f('06_Management_and_Administration/Security_Sensitive','security');

insert into settings (key, value, description) values
 ('session.idle_minutes','30','Minutes of inactivity before a session expires'),
 ('session.absolute_hours','8','Maximum session lifetime in hours'),
 ('approvals.require_second_person','true','Content must be approved by someone other than the person who submitted it'),
 ('tasks.escalation_days','3','Days past due before an open task is flagged as escalated'),
 ('compliance.deadline_window_days','60','Days ahead to surface licence and training deadlines'),
 ('documents.storage_provider','"local_synthetic"','Document storage adapter: local_synthetic (development) or google_drive (requires authorised integration)'),
 ('documents.max_upload_mb','10','Maximum upload size in megabytes'),
 ('mortgage.loan_milestones','["Application","Processing","Underwriting","Closing","Funded"]','PENDING CONFIGURATION — placeholder milestone labels until the ARIVE milestone list is confirmed'),
 ('org.departments','["Management","Administration","Sales","Processing","Finance","Compliance","IT"]','PENDING CONFIGURATION — department list'),
 ('wiki.categories','["Company information","Employee handbook","Policies and procedures","MLO onboarding","Mortgage operations","Licensing and compliance","Finance and accounting procedures","Cybersecurity","Google Workspace","ARIVE and approved applications","Lender resources","Templates and forms","Frequently asked questions","Training and educational resources"]','Knowledge hub categories');

insert into integrations (key, name, purpose, status, detail) values
 ('google_sso','Google Workspace sign-in','Company single sign-on (OpenID Connect)','not_connected','Requires an internal Google Workspace OAuth client. Not configured.'),
 ('google_drive','Google Shared Drives','Document storage of record','not_connected','Adapter interface only. Development uses the local synthetic repository.'),
 ('google_sheets','Google Sheets','Transitional legacy reporting exports','not_connected','Interface only. No sheet is read or written.'),
 ('arive','ARIVE','Authoritative loan origination system','not_connected','Reference fields only. No ARIVE API connection exists.'),
 ('notifications_email','Email notifications','Outbound notification delivery','test_adapter','Messages are captured in the local test outbox and never transmitted.'),
 ('google_workspace_security','Google Workspace security','MFA and account security posture','not_connected','Future interface. The portal does not verify Workspace MFA.'),
 ('apple_mdm','Apple device management','Apple device compliance','not_connected','Future interface.'),
 ('microsoft_intune','Microsoft Intune','Windows device compliance','not_connected','Future interface.'),
 ('bitdefender','Bitdefender GravityZone','Endpoint protection status','not_connected','Future interface.');
