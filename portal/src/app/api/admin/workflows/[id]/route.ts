import { api } from "@/lib/http";
import { saveTemplate } from "@/lib/services/admin";

export const PATCH = api<undefined, { id: string }>({ perm: "onboarding.manage" }, async ({ db, user, params, req }) => saveTemplate(db, user, await req.json().catch(() => ({})), params.id));
