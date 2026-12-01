import { api } from "@/lib/http";
import { createUser, listUsers } from "@/lib/services/admin";

export const GET = api({ perm: "admin.view" }, async ({ db }) => listUsers(db));
export const POST = api({ perm: "admin.manage", rate: { limit: 60, windowSeconds: 3600 } }, async ({ db, user, req }) => createUser(db, user, await req.json().catch(() => ({}))));
