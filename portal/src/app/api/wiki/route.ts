import { api } from "@/lib/http";
import { createArticle, listArticles } from "@/lib/services/wiki";

export const GET = api({ perm: "wiki.view" }, async ({ db, user, url }) =>
  (await listArticles(db, user, { manage: url.searchParams.get("manage") === "1" })).map(({ body, ...a }) => ({ ...a, body_length: body.length })));
export const POST = api({ perm: "wiki.create" }, async ({ db, user, req }) => createArticle(db, user, await req.json().catch(() => ({}))));
