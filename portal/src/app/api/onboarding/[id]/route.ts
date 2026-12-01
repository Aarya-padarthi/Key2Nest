import { api } from "@/lib/http";
import { getOnboarding } from "@/lib/services/workflows";

// Any signed-in user may ask; the database returns only workflows they may see (own, owned stage, or onboarding.view).
export const GET = api<undefined, { id: string }>({ perm: null }, async ({ db, params }) => getOnboarding(db, params.id));
