import { api } from "@/lib/http";
import { markLeft } from "@/lib/services/employees";

export const POST = api<undefined, { id: string }>({ perm: "employees.archive" }, async ({ db, user, params }) => markLeft(db, user, params.id));
