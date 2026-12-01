import { api } from "@/lib/http";
import { archiveResource, updateResource } from "@/lib/resources";

type P = { resource: string; id: string };
export const PATCH = api<undefined, P>({ perm: null }, async ({ db, user, params, req }) => updateResource(db, user, params.resource, params.id, await req.json().catch(() => ({}))));
export const DELETE = api<undefined, P>({ perm: null }, async ({ db, user, params }) => archiveResource(db, user, params.resource, params.id));
