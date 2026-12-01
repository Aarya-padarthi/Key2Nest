import { api } from "@/lib/http";
import { convertLead } from "@/lib/services/mortgage";

export const POST = api<undefined, { id: string }>({ perm: "mortgage.create" }, async ({ db, user, params, req }) => convertLead(db, user, params.id, await req.json().catch(() => ({}))));
