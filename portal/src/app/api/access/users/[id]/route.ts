import { api } from "@/lib/http";
import { effectiveAccess, updateUser } from "@/lib/services/access";

type P = { id: string };
// Effective permission preview. Anyone may read their own; others need access.view and visibility of the account.
export const GET = api<undefined, P>({ perm: null }, async ({ db, user, params }) => effectiveAccess(db, user, params.id));
export const PATCH = api<undefined, P>({ perm: "access.edit", rate: { limit: 120, windowSeconds: 3600 } }, async ({ db, user, params, req }) => updateUser(db, user, params.id, await req.json().catch(() => ({}))));
