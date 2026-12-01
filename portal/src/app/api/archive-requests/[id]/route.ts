import { api } from "@/lib/http";
import { z } from "zod";
import { decideArchive } from "@/lib/services/documents";

const schema = z.object({ approve: z.boolean() });
export const POST = api<z.infer<typeof schema>, { id: string }>({ perm: "documents.archive", schema }, async ({ db, user, params, body }) => decideArchive(db, user, params.id, body.approve));
