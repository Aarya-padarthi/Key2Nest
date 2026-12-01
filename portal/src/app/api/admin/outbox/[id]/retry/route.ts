import { api } from "@/lib/http";
import { retryOutbox } from "@/lib/services/notify";

export const POST = api<undefined, { id: string }>({ perm: "admin.edit" }, async ({ db, user, params }) => retryOutbox(db, user, params.id));
