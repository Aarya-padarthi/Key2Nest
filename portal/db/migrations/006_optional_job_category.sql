-- Job category is no longer entered on employee forms. The column is kept for future use and
-- existing values are untouched; it simply becomes optional. Reporting manager was already optional.
alter table employees alter column job_category drop not null;
