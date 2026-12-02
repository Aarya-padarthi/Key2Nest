import { api } from "@/lib/http";
import { q } from "@/lib/db";

/** Management-level totals only. Individual compensation records need finance.view_all. */
export const GET = api({ perm: "finance.view" }, async ({ db }) => q(db, "select dimension, label, records, total_cents from finance_summary()"));
