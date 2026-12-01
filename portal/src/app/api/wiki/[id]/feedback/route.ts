import { api } from "@/lib/http";
import { z } from "zod";
import { addFeedback } from "@/lib/services/wiki";

const schema = z.object({ body: z.string().trim().min(3, "Describe the correction").max(2000) });
export const POST = api<z.infer<typeof schema>, { id: string }>({ perm: "wiki.view", schema, rate: { limit: 20, windowSeconds: 3600 } }, async ({ db, user, params, body }) => addFeedback(db, user, params.id, body.body));
