import { api } from "@/lib/http";
import { listAudit } from "@/lib/services/admin";

export const GET = api({ perm: "audit.view" }, async ({ db, url }) => listAudit(db, { search: url.searchParams.get("q") ?? undefined, entity: url.searchParams.get("entity") ?? undefined }));
