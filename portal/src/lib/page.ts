import "server-only";
import { tx, q, one, type Db } from "./db";
import { requirePageUser } from "./auth/session";

/** Page-side data access: authenticated user plus a runner bound to that user's database context. */
export async function pageCtx() {
  const user = await requirePageUser();
  return { user, run: <T>(fn: (db: Db) => Promise<T>) => tx(user.id, fn) };
}
export type Search = Promise<Record<string, string | string[] | undefined>>;
export const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
export { opts } from "./labels";

/** Option lists for forms, drawn from the authoritative tables (never retyped). */
export async function lookups(db: Db) {
  const employees = (await q<{ id: string; label: string; job_category: string | null; record_group: string }>(db,
    "select id, first_name || ' ' || last_name || ' (' || employee_code || ')' as label, job_category, record_group from employees where archived_at is null and employment_status <> 'inactive' order by last_name, first_name"));
  const users = await q<{ value: string; label: string }>(db, "select id as value, display_name as label from user_directory order by display_name");
  const roles = await q<{ value: string; label: string }>(db, "select key as value, name as label from roles where is_active order by sort");
  const setting = async (key: string) => ((await one<{ value: string[] }>(db, "select value from settings where key = $1", [key]))?.value ?? []).map((v) => ({ value: v, label: v }));
  return {
    employees: employees.map((e) => ({ value: e.id, label: e.label })),
    mlos: employees.filter((e) => e.record_group === "loan_officer").map((e) => ({ value: e.id, label: e.label })),
    processors: employees.filter((e) => e.job_category === "processor").map((e) => ({ value: e.id, label: e.label })),
    users, roles,
    // Employee types the caller may assign: selectable, and inside their edit scope.
    types: await q<{ value: string; label: string }>(db, "select key as value, name as label from employee_types where is_selectable and app_edits_group(key) order by sort, name"),
    allTypes: await q<{ value: string; label: string }>(db, "select key as value, name as label from employee_types order by sort, name"),
    departments: await setting("org.departments"),
    milestones: await setting("mortgage.loan_milestones"),
    categories: await setting("wiki.categories"),
  };
}
