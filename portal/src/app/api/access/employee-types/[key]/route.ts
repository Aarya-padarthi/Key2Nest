import { api } from "@/lib/http";
import { updateEmployeeType } from "@/lib/services/access";

export const PATCH = api<undefined, { key: string }>({ perm: "access.manage" }, async ({ db, user, params, req }) => updateEmployeeType(db, user, params.key, await req.json().catch(() => ({}))));
