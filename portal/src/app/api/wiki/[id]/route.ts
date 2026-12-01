import { api } from "@/lib/http";
import { getArticle, updateArticle } from "@/lib/services/wiki";

type P = { id: string };
// GET takes the article slug; PATCH takes the article id.
export const GET = api<undefined, P>({ perm: "wiki.view" }, async ({ db, params }) => getArticle(db, params.id));
export const PATCH = api<undefined, P>({ perm: "wiki.edit" }, async ({ db, user, params, req }) => updateArticle(db, user, params.id, await req.json().catch(() => ({}))));
