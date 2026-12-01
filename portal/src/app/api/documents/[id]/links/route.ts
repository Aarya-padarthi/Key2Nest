import { api } from "@/lib/http";
import { linkDocument, unlinkDocument } from "@/lib/services/documents";

type P = { id: string };
export const POST = api<undefined, P>({ perm: "documents.edit" }, async ({ db, user, params, req }) => linkDocument(db, user, params.id, await req.json().catch(() => ({}))));
export const DELETE = api<undefined, P>({ perm: "documents.edit" }, async ({ db, user, params, req }) => unlinkDocument(db, user, params.id, await req.json().catch(() => ({}))));
