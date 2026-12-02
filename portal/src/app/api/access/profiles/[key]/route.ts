import { api } from "@/lib/http";
import { profileHistory, updateProfile } from "@/lib/services/access";

type P = { key: string };
export const GET = api<undefined, P>({ perm: "access.view" }, async ({ db, params }) => profileHistory(db, params.key));
export const PATCH = api<undefined, P>({ perm: "access.manage" }, async ({ db, user, params, req }) => updateProfile(db, user, params.key, await req.json().catch(() => ({}))));
