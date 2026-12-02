import { api } from "@/lib/http";
import { createUser, listUsers } from "@/lib/services/access";

export const GET = api({ perm: "access.view" }, async ({ db }) => listUsers(db));
export const POST = api({ perm: "access.edit", rate: { limit: 60, windowSeconds: 3600 } }, async ({ db, user, req }) => createUser(db, user, await req.json().catch(() => ({}))));
