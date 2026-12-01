import { api } from "@/lib/http";
import { acknowledge } from "@/lib/services/announcements";

export const POST = api<undefined, { id: string }>({ perm: "announcements.view" }, async ({ db, user, params }) => acknowledge(db, user, params.id));
