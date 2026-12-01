import { api } from "@/lib/http";
import { z } from "zod";
import { resolveFeedback } from "@/lib/services/wiki";

const schema = z.object({ status: z.enum(["resolved", "dismissed"]) });
export const PATCH = api<z.infer<typeof schema>, { id: string }>({ perm: "wiki.edit", schema }, async ({ db, user, params, body }) => resolveFeedback(db, user, params.id, body.status));
