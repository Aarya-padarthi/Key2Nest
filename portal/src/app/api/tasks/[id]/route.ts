import { api } from "@/lib/http";
import { getTask, updateTask } from "@/lib/services/tasks";

type P = { id: string };
export const GET = api<undefined, P>({ perm: "tasks.view" }, async ({ db, params }) => getTask(db, params.id));
export const PATCH = api<undefined, P>({ perm: "tasks.edit" }, async ({ db, user, params, req }) => updateTask(db, user, params.id, await req.json().catch(() => ({}))));
