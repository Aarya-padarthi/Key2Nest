import { api } from "@/lib/http";
import { z } from "zod";
import { requestArchive } from "@/lib/services/documents";

const schema = z.object({ reason: z.string().trim().min(3, "Give a reason").max(500) });
export const POST = api<z.infer<typeof schema>, { id: string }>({ perm: "documents.edit", schema }, async ({ db, user, params, body }) => requestArchive(db, user, params.id, body.reason));
