import { api } from "@/lib/http";
import { updateSetting } from "@/lib/services/admin";

export const PATCH = api<undefined, { key: string }>({ perm: "admin.manage" }, async ({ db, user, params, req }) => updateSetting(db, user, params.key, await req.json().catch(() => ({}))));
