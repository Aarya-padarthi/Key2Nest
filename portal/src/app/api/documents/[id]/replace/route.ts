import { api } from "@/lib/http";
import { replaceDocument } from "@/lib/services/documents";
import { invalid } from "@/lib/errors";

export const POST = api<undefined, { id: string }>({ perm: "documents.edit" }, async ({ db, user, params, req }) => {
  const form = await req.formData().catch(() => null);
  if (!form) throw invalid("Upload must be sent as form data.");
  return replaceDocument(db, user, params.id, form);
});
