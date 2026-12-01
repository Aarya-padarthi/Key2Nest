import { api } from "@/lib/http";
import { permissionMatrix, setPermission } from "@/lib/services/admin";

export const GET = api({ perm: "admin.view" }, async ({ db }) => permissionMatrix(db));
export const POST = api({ perm: "admin.manage", rate: { limit: 300, windowSeconds: 3600 } }, async ({ db, user, req }) => setPermission(db, user, await req.json().catch(() => ({}))));
