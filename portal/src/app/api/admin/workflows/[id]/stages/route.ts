import { api } from "@/lib/http";
import { saveStage } from "@/lib/services/admin";

export const POST = api<undefined, { id: string }>({ perm: "onboarding.manage" }, async ({ db, user, params, req }) => saveStage(db, user, params.id, await req.json().catch(() => ({}))));
