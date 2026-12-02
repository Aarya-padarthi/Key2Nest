import { api } from "@/lib/http";
import { createProfile, listProfiles } from "@/lib/services/access";

export const GET = api({ perm: "access.view" }, async ({ db }) => listProfiles(db));
export const POST = api({ perm: "access.manage", rate: { limit: 60, windowSeconds: 3600 } }, async ({ db, user, req }) => createProfile(db, user, await req.json().catch(() => ({}))));
