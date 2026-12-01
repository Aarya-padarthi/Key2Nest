import "server-only";
import { q, type Db } from "../db";
import { can, type SessionUser } from "../permissions";

export type Hit = { type: string; title: string; detail: string | null; href: string };

/**
 * Global search. Each query runs under the caller's database policies, and wiki results are
 * limited to published articles for readers, so search can only return what the user could open.
 */
export async function search(db: Db, user: SessionUser, term: string): Promise<Hit[]> {
  const t = term.trim().slice(0, 80);
  if (t.length < 2) return [];
  const like = `%${t.replace(/[%_\\]/g, "\\$&")}%`;
  const hits: Hit[] = [];
  const add = async (sql: string) => hits.push(...(await q<Hit>(db, sql, [like])));
  if (can(user, "employees.view")) {
    await add(`select 'Employee' as type, first_name || ' ' || last_name as title, designation || ' · ' || employee_code as detail, '/employees/' || id as href
      from employees where archived_at is null and (first_name || ' ' || last_name ilike $1 or employee_code ilike $1 or designation ilike $1 or work_email ilike $1 or department ilike $1) limit 6`);
  }
  if (can(user, "wiki.view")) {
    const editor = can(user, "wiki.edit") || can(user, "wiki.approve");
    await add(`select 'Wiki' as type, title, category || case when status <> 'published' then ' · ' || status else '' end as detail, '/wiki/' || slug as href
      from wiki_articles where ${editor ? "status <> 'archived'" : "status = 'published'"} and (title ilike $1 or summary ilike $1 or body ilike $1 or array_to_string(tags, ' ') ilike $1) limit 6`);
  }
  if (can(user, "documents.view")) {
    await add(`select 'Document' as type, d.title, f.path as detail, '/documents/' || d.id as href
      from documents d join folders f on f.id = d.folder_id where d.archived_at is null and (d.title ilike $1 or d.category ilike $1 or d.description ilike $1) limit 6`);
  }
  if (can(user, "announcements.view")) {
    await add(`select 'Announcement' as type, title, null as detail, '/announcements/' || id as href from announcements a
      where (a.status = 'published' or (a.status = 'scheduled' and a.publish_at <= now())) and (title ilike $1 or body ilike $1) limit 4`);
  }
  if (can(user, "tasks.view")) {
    await add(`select 'Task' as type, title, status as detail, '/tasks/' || id as href from tasks where archived_at is null and title ilike $1 limit 5`);
  }
  if (can(user, "mortgage.view")) {
    await add(`select 'Lead' as type, lead_code as title, contact_label as detail, '/mortgage?tab=leads' as href from leads where archived_at is null and (lead_code ilike $1 or contact_label ilike $1) limit 4`);
    await add(`select 'Loan' as type, loan_code as title, milestone as detail, '/mortgage?tab=loans' as href from loans where archived_at is null and (loan_code ilike $1 or arive_ref ilike $1) limit 4`);
  }
  return hits;
}
