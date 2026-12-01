import { api } from "@/lib/http";
import { updateUser } from "@/lib/services/admin";

export const PATCH = api<undefined, { id: string }>({ perm: "admin.edit", rate: { limit: 120, windowSeconds: 3600 } }, async ({ db, user, params, req }) => updateUser(db, user, params.id, await req.json().catch(() => ({}))));
