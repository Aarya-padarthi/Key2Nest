import { api } from "@/lib/http";
import { z } from "zod";
import { articleAction } from "@/lib/services/wiki";

const schema = z.object({ action: z.enum(["submit", "approve", "reject", "archive", "restore"]), version: z.number().int().positive() });
export const POST = api<z.infer<typeof schema>, { id: string }>({ perm: "wiki.view", schema }, async ({ db, user, params, body }) => articleAction(db, user, params.id, body));
