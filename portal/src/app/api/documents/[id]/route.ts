import { api } from "@/lib/http";
import { getDocument, updateDocument } from "@/lib/services/documents";

type P = { id: string };
export const GET = api<undefined, P>({ perm: "documents.view" }, async ({ db, params }) => getDocument(db, params.id));
export const PATCH = api<undefined, P>({ perm: "documents.edit" }, async ({ db, user, params, req }) => updateDocument(db, user, params.id, await req.json().catch(() => ({}))));
