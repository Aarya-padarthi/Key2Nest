import { api } from "@/lib/http";
import { setIntegrationStatus } from "@/lib/services/admin";

export const PATCH = api<undefined, { key: string }>({ perm: "admin.manage" }, async ({ db, user, params, req }) => setIntegrationStatus(db, user, params.key, await req.json().catch(() => ({}))));
