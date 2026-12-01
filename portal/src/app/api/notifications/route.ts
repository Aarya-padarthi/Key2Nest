import { api } from "@/lib/http";
import { q } from "@/lib/db";

export const GET = api({ perm: null }, async ({ db }) => q(db, "select id, title, body, href, read_at, created_at from notifications order by created_at desc limit 30"));
export const POST = api({ perm: null }, async ({ db }) => {
  await db.query("update notifications set read_at = now() where read_at is null");
});
