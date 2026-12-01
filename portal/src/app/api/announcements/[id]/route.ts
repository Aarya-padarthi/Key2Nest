import { api } from "@/lib/http";
import { getAnnouncement, updateAnnouncement } from "@/lib/services/announcements";

type P = { id: string };
export const GET = api<undefined, P>({ perm: "announcements.view" }, async ({ db, params }) => getAnnouncement(db, params.id));
export const PATCH = api<undefined, P>({ perm: "announcements.create" }, async ({ db, user, params, req }) => updateAnnouncement(db, user, params.id, await req.json().catch(() => ({}))));
