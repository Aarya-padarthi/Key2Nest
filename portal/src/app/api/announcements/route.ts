import { api } from "@/lib/http";
import { can } from "@/lib/permissions";
import { createAnnouncement, feed, manageList } from "@/lib/services/announcements";

export const GET = api({ perm: "announcements.view" }, async ({ db, user, url }) =>
  url.searchParams.get("manage") === "1" && (can(user, "announcements.create") || can(user, "announcements.approve")) ? manageList(db) : feed(db));
export const POST = api({ perm: "announcements.create" }, async ({ db, user, req }) => createAnnouncement(db, user, await req.json().catch(() => ({}))));
