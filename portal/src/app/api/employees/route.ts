import { api } from "@/lib/http";
import { createEmployee, listEmployees } from "@/lib/services/employees";

export const GET = api({ perm: "employees.view" }, async ({ db }) => listEmployees(db));
export const POST = api({ perm: "employees.create" }, async ({ db, user, req }) => createEmployee(db, user, await req.json().catch(() => ({}))));
