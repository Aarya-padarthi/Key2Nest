import { api } from "@/lib/http";
import { addDocumentLink } from "@/lib/services/documents";

export const POST = api({ perm: "documents.create", rate: { limit: 120, windowSeconds: 3600 } }, async ({ db, user, req }) => addDocumentLink(db, user, await req.json().catch(() => ({}))));
