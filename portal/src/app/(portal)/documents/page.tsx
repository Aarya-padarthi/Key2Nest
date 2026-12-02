import Link from "next/link";
import { pageCtx, first, type Search } from "@/lib/page";
import { can } from "@/lib/permissions";
import { listDocuments, listFolders, type Folder } from "@/lib/services/documents";
import { setting } from "@/lib/services/settings";
import { PageHead, Denied } from "@/components/page";
import { KnowledgeTabs } from "@/components/areas";
import { DataTable, FormButton } from "@/components/ui";

export const metadata = { title: "Documents" };

function Tree({ folders, parent, current }: { folders: Folder[]; parent: string | null; current?: string }) {
  // A folder whose parent is not visible to the user is shown at the top level.
  const ids = new Set(folders.map((f) => f.id));
  const kids = folders.filter((f) => (parent === null ? !f.parent_id || !ids.has(f.parent_id) : f.parent_id === parent));
  if (!kids.length) return null;
  return (
    <ul className={parent === null ? "tree" : undefined}>
      {kids.map((f) => (
        <li key={f.id}>
          <Link href={`/documents?folder=${f.id}`} aria-current={current === f.id ? "true" : undefined}>{f.name}{f.doc_count > 0 && <span className="muted">{f.doc_count}</span>}</Link>
          <Tree folders={folders} parent={f.id} current={current} />
        </li>
      ))}
    </ul>
  );
}

export default async function Documents({ searchParams }: { searchParams: Search }) {
  const { user, run } = await pageCtx();
  if (!can(user, "documents.view")) return <Denied what="the document centre" />;
  const sp = await searchParams;
  const folderId = first(sp.folder);
  const term = first(sp.q)?.trim();
  const [folders, docs, provider] = await run(async (db) => [
    await listFolders(db),
    await listDocuments(db, { folderId: term ? undefined : folderId, search: term }),
    await setting<string>(db, "documents.storage_provider", "local_synthetic"),
  ] as const);
  const folder = folders.find((f) => f.id === folderId);
  return (
    <>
      <PageHead title="Documents" crumbs={[{ label: "Knowledge", href: "/knowledge" }]} description="Company documents by area. Documents are kept in Google Drive and linked here; you see only what you are permitted to open."
        actions={can(user, "documents.create") && folders.length > 0 && <>
          <FormButton label="Add Drive link" variant="primary" defaultOpen={first(sp.link) === "1"}
            spec={{ title: "Add a document link", url: "/api/documents/link", success: "Document link added.", submitLabel: "Add link", redirect: "/documents/{id}",
              intro: "Paste the link to the file in Google Drive. The file stays in Drive; the portal records where it is and who may see it here.",
              fields: [
                { name: "folder_id", label: "Area", type: "select", required: true, wide: true, options: folders.map((f) => ({ value: f.id, label: f.path.replace(/_/g, " ") })) },
                { name: "title", label: "Title", required: true }, { name: "category", label: "Category", placeholder: "Policy, SOP, Template, Lender resource…" },
                { name: "url", label: "Google Drive link", required: true, wide: true, placeholder: "https://drive.google.com/…" },
                { name: "description", label: "Description", type: "textarea" },
                { name: "restricted", label: "Restricted document", type: "checkbox", wide: true, help: "visible only to you, document managers and people you name individually" },
              ] }} initial={{ folder_id: folderId ?? "" }} />
          <FormButton label="Upload file" defaultOpen={first(sp.new) === "1"}
            spec={{ title: "Upload a file", url: "/api/documents", multipart: true, success: "Document uploaded and recorded.", submitLabel: "Upload", redirect: "/documents/{id}",
              intro: provider === "local_synthetic" ? "Development only: the file is stored in the portal's synthetic repository, not in Google Drive." : "Uploads will fail: Google Drive storage is not connected.",
              fields: [
                { name: "folder_id", label: "Area", type: "select", required: true, wide: true, options: folders.map((f) => ({ value: f.id, label: f.path.replace(/_/g, " ") })) },
                { name: "title", label: "Title", required: true }, { name: "category", label: "Category" },
                { name: "description", label: "Description", type: "textarea" },
                { name: "file", label: "File", type: "file", required: true, wide: true, help: "PDF, PNG, JPG, TXT, CSV, DOCX or XLSX." },
                { name: "restricted", label: "Restricted document", type: "checkbox", wide: true, help: "visible only to you, document managers and people you name individually" },
              ] }} initial={{ folder_id: folderId ?? "" }} />
        </>} />
      <KnowledgeTabs user={user} current="documents" />
      <div className="grid" id="doc-grid" style={{ gridTemplateColumns: "minmax(0, 300px) minmax(0, 1fr)", alignItems: "start" }}>
        <aside className="card" aria-label="Folders">
          <h3 style={{ marginBottom: 8 }}>Areas</h3>
          {folders.length === 0 ? <p className="muted">No folders are available to your role.</p> : <Tree folders={folders} parent={null} current={folderId} />}
        </aside>
        <div className="stack">
          <form className="row" role="search" action="/documents">
            <input type="search" name="q" defaultValue={term ?? ""} placeholder="Search documents you can access…" aria-label="Search documents" style={{ maxWidth: 420 }} />
            <button className="btn" type="submit">Search</button>
            {(term || folderId) && <Link href="/documents" className="small">Show all</Link>}
          </form>
          <h2>{term ? `Results for “${term}”` : folder ? folder.path.replaceAll("/", " / ") : "All accessible documents"}</h2>
          <DataTable rows={docs.map((x) => ({ ...x, kind: x.is_link ? "Drive link" : "File", access: !x.folder_visible ? "shared with you" : x.restricted ? "restricted" : "" }))}
            columns={[
              { key: "title", label: "Title", href: "/documents/{id}" }, { key: "access", label: "Access", type: "badge", hideSm: true }, { key: "category", label: "Category", hideSm: true },
              { key: "folder_path", label: "Area", hideSm: true }, { key: "kind", label: "Type", hideSm: true },
              { key: "uploaded_by_name", label: "Uploaded by", hideSm: true }, { key: "uploaded_at", label: "Updated", type: "datetime" },
            ]}
            searchKeys={["title", "category", "file_name", "folder_path"]} empty="No documents in this location yet." />
        </div>
      </div>
      <style>{`@media (max-width: 860px) { #doc-grid { grid-template-columns: 1fr !important; } }`}</style>
    </>
  );
}
