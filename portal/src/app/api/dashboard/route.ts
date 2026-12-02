import { api } from "@/lib/http";
import { home } from "@/lib/services/dashboard";

export const GET = api({ perm: null }, async ({ db, user }) => home(db, user));
