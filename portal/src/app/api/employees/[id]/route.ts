import { api } from "@/lib/http";
import { archiveEmployee, getEmployee, updateEmployee } from "@/lib/services/employees";

type P = { id: string };
export const GET = api<undefined, P>({ perm: "employees.view" }, async ({ db, params }) => getEmployee(db, params.id));
export const PATCH = api<undefined, P>({ perm: "employees.edit" }, async ({ db, user, params, req }) => updateEmployee(db, user, params.id, await req.json().catch(() => ({}))));
export const DELETE = api<undefined, P>({ perm: "employees.archive" }, async ({ db, user, params }) => archiveEmployee(db, user, params.id));
