import { api } from "@/lib/http";
import { listTemplates, saveTemplate } from "@/lib/services/admin";

export const GET = api({ perm: "onboarding.view" }, async ({ db }) => listTemplates(db));
export const POST = api({ perm: "onboarding.manage" }, async ({ db, user, req }) => saveTemplate(db, user, await req.json().catch(() => ({}))));
