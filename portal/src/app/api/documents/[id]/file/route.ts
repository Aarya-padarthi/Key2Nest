import { api } from "@/lib/http";
import { readDocumentFile } from "@/lib/services/documents";

/** Authorised file delivery. Never a public link; responses are not cacheable. */
export const GET = api<undefined, { id: string }>({ perm: "documents.view", rate: { limit: 300, windowSeconds: 3600 } }, async ({ db, user, params, url }) => {
  const v = url.searchParams.get("v");
  const f = await readDocumentFile(db, user, params.id, v ? Number(v) : undefined);
  if ("redirect" in f) return new Response(null, { status: 302, headers: { Location: String(f.redirect), "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" } });
  const inline = f.inline && url.searchParams.get("download") !== "1";
  return new Response(new Uint8Array(f.data), {
    headers: {
      "Content-Type": inline ? f.mimeType : "application/octet-stream",
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${f.fileName.replace(/"/g, "")}"`,
      "Content-Length": String(f.data.length),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
});
