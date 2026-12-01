import { api } from "@/lib/http";
import { z } from "zod";
import { addComment } from "@/lib/services/tasks";

const schema = z.object({ body: z.string().trim().min(1, "Write a comment").max(2000) });
export const POST = api<z.infer<typeof schema>, { id: string }>({ perm: "tasks.view", schema }, async ({ db, user, params, body }) => addComment(db, user, params.id, body.body));
