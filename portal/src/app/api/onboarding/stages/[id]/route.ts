import { api } from "@/lib/http";
import { z } from "zod";
import { stageAction } from "@/lib/services/workflows";

const schema = z.object({ action: z.enum(["start", "wait", "complete", "exception", "resolve", "skip"]), version: z.number().int().positive(), note: z.string().trim().max(1000).nullish() });
// Stage owners (by role) may act without onboarding.edit; the service checks ownership.
export const POST = api<z.infer<typeof schema>, { id: string }>({ perm: null, schema }, async ({ db, user, params, body }) => stageAction(db, user, params.id, body));
