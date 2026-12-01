import { api } from "@/lib/http";
import { can } from "@/lib/permissions";
import { createTask, listTasks } from "@/lib/services/tasks";

export const GET = api({ perm: "tasks.view" }, async ({ db, user, url }) => listTasks(db, user, url.searchParams.get("scope") === "all" && can(user, "tasks.view_all") ? "all" : "mine"));
export const POST = api({ perm: "tasks.create" }, async ({ db, user, req }) => createTask(db, user, await req.json().catch(() => ({}))));
