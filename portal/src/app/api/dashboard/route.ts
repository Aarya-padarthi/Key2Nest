import { api } from "@/lib/http";
import { dashboard } from "@/lib/services/dashboard";

export const GET = api({ perm: null }, async ({ db, user }) => dashboard(db, user));
