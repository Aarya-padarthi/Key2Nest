import { api } from "@/lib/http";
import { can } from "@/lib/permissions";
import { forbidden } from "@/lib/errors";
import { createResource, listResource, resource, type ResourceKey } from "@/lib/resources";

type P = { resource: string };
export const GET = api<undefined, P>({ perm: null }, async ({ db, user, params }) => {
  const r = resource(params.resource);
  if (r.viewPerm && !can(user, r.viewPerm)) throw forbidden();
  return listResource(db, params.resource as ResourceKey);
});
export const POST = api<undefined, P>({ perm: null }, async ({ db, user, params, req }) => createResource(db, user, params.resource, await req.json().catch(() => ({}))));
