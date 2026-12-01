import { api } from "@/lib/http";
import { search } from "@/lib/services/search";

export const GET = api({ perm: null, rate: { limit: 240, windowSeconds: 60 } }, async ({ db, user, url }) => search(db, user, url.searchParams.get("q") ?? ""));
