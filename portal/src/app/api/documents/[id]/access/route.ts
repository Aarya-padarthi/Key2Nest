import { api } from "@/lib/http";
import { removeDocumentAccess, setDocumentAccess } from "@/lib/services/documents";

type P = { id: string };
export const POST = api<undefined, P>({ perm: "documents.manage" }, async ({ db, user, params, req }) => setDocumentAccess(db, user, params.id, await req.json().catch(() => ({}))));
export const DELETE = api<undefined, P>({ perm: "documents.manage" }, async ({ db, user, params, req }) => removeDocumentAccess(db, user, params.id, await req.json().catch(() => ({}))));
