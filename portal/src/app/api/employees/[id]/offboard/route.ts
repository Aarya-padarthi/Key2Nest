import { api } from "@/lib/http";
import { startOffboarding } from "@/lib/services/employees";

export const POST = api<undefined, { id: string }>({ perm: "employees.archive" }, async ({ db, user, params, req }) => startOffboarding(db, user, params.id, await req.json().catch(() => ({}))));
