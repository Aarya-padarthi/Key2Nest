import { api } from "@/lib/http";
import { forbidden } from "@/lib/errors";
import { getPersonnel, updatePersonnel } from "@/lib/services/employees";

type P = { id: string };
// Readable by holders of personnel.view and by the employee themself; the database policy decides.
export const GET = api<undefined, P>({ perm: null }, async ({ db, params }) => {
  const rec = await getPersonnel(db, params.id);
  if (!rec) throw forbidden();
  return rec;
});
export const PATCH = api<undefined, P>({ perm: "personnel.edit" }, async ({ db, user, params, req }) => updatePersonnel(db, user, params.id, await req.json().catch(() => ({}))));
