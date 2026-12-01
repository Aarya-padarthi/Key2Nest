import { api } from "@/lib/http";
import { listDocuments, listFolders, uploadDocument } from "@/lib/services/documents";
import { invalid } from "@/lib/errors";

export const GET = api({ perm: "documents.view" }, async ({ db, url }) => ({
  folders: await listFolders(db),
  documents: await listDocuments(db, { folderId: url.searchParams.get("folder") ?? undefined, search: url.searchParams.get("q") ?? undefined }),
}));
export const POST = api({ perm: "documents.create", rate: { limit: 60, windowSeconds: 3600 } }, async ({ db, user, req }) => {
  const form = await req.formData().catch(() => null);
  if (!form) throw invalid("Upload must be sent as form data.");
  return uploadDocument(db, user, form);
});
