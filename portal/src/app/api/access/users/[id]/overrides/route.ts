import { api } from "@/lib/http";
import { removeOverride, setOverride } from "@/lib/services/access";

type P = { id: string };
export const POST = api<undefined, P>({ perm: "access.edit", rate: { limit: 120, windowSeconds: 3600 } }, async ({ db, user, params, req }) => setOverride(db, user, params.id, await req.json().catch(() => ({}))));
export const DELETE = api<undefined, P>({ perm: "access.edit" }, async ({ db, user, params, req }) => removeOverride(db, user, params.id, await req.json().catch(() => ({}))));
