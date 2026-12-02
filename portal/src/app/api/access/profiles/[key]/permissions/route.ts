import { api } from "@/lib/http";
import { setProfilePermission } from "@/lib/services/access";

export const POST = api<undefined, { key: string }>({ perm: "access.manage", rate: { limit: 600, windowSeconds: 3600 } }, async ({ db, user, params, req }) => setProfilePermission(db, user, params.key, await req.json().catch(() => ({}))));
