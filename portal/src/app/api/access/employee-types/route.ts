import { api } from "@/lib/http";
import { createEmployeeType, listEmployeeTypes } from "@/lib/services/access";

// Type names are not sensitive; managing them needs access.manage.
export const GET = api({ perm: "access.view" }, async ({ db }) => listEmployeeTypes(db));
export const POST = api({ perm: "access.manage" }, async ({ db, user, req }) => createEmployeeType(db, user, await req.json().catch(() => ({}))));
