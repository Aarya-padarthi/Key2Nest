import { api } from "@/lib/http";
import { z } from "zod";
import { announcementAction } from "@/lib/services/announcements";

const schema = z.object({ action: z.enum(["submit", "approve", "reject", "archive"]), version: z.number().int().positive() });
export const POST = api<z.infer<typeof schema>, { id: string }>({ perm: "announcements.view", schema }, async ({ db, user, params, body }) => announcementAction(db, user, params.id, body));
