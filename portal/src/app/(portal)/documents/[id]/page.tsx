import Link from "next/link";
import { notFound } from "next/navigation";
import { pageCtx, lookups } from "@/lib/page";
import { can } from "@/lib/permissions";
import { AppError } from "@/lib/errors";
import { getDocument } from "@/lib/services/documents";
import { PageHead, Denied } from "@/components/page";
import { ActionButton, FormButton } from "@/components/ui";
import { fmt } from "@/lib/format";

export const metadata = { title: "Document" };
const HREF: Record<string, string> = { employee: "/employees/" };

export default async function DocumentPage({ params }: { params: Promise<{ id: string }> }) {
  const { user, run } = await pageCtx();
  if (!can(user, "documents.view")) return <Denied what="the document centre" />;
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const data = await run(async (db) => ({ ...(await getDocument(db, id)), l: can(user, "documents.edit") || can(user, "documents.manage") ? await lookups(db) : null }))
    .catch((e) => { if (e instanceof AppError && e.status === 404) notFound(); throw e; });
  const { doc: d, versions, links, access, manageable } = data;
  const file = `/api/documents/${d.id}/file`;
  // An individual grant is read-only; editing needs access to the folder itself.
  const edit = can(user, "documents.edit") && !d.archived_at && d.folder_visible;
  const previewable = ["application/pdf", "image/png", "image/jpeg", "text/plain"].includes(d.mime_type);
  return (
    <>
      <PageHead title={d.title} crumbs={[{ label: "Knowledge", href: "/knowledge" }, { label: "Documents", href: "/documents" }, ...(d.folder_visible ? [{ label: d.folder_path.split("/").pop()!, href: `/documents?folder=${d.folder_id}` }] : [])]} description={d.description ?? undefined}
        actions={<>
          {d.is_link ? <a className="btn primary" href={file} target="_blank" rel="noopener noreferrer">Open in Google Drive</a> : <a className="btn primary" href={`${file}?download=1`}>Download</a>}
          {!d.is_link && previewable && <a className="btn" href={file} target="_blank" rel="noopener noreferrer">Open</a>}
          {edit && <FormButton label="Edit details" spec={{ title: "Edit document details", url: `/api/documents/${d.id}`, method: "PATCH", extra: { version: d.version }, success: "Document details updated.",
            fields: [{ name: "title", label: "Title", required: true, wide: true }, { name: "category", label: "Category" }, { name: "description", label: "Description", type: "textarea" },
              { name: "restricted", label: "Restricted document", type: "checkbox", wide: true, help: "visible only to the uploader, document managers and named people" }] }} initial={d} />}
          {edit && !d.is_link && <FormButton label="Upload new version" spec={{ title: "Upload new version", url: `/api/documents/${d.id}/replace`, multipart: true, extra: { version: d.version }, submitLabel: "Upload", success: "New version uploaded. Earlier versions are retained.",
            fields: [{ name: "file", label: "Replacement file", type: "file", required: true, wide: true }] }} />}
          {edit && !d.pending_archive && <ActionButton spec={{ label: "Request archive", variant: "danger", url: `/api/documents/${d.id}/archive-request`, prompt: { name: "reason", label: "Reason for archiving", required: true }, success: "Archive request submitted for approval." }} />}
        </>} />
      {d.archived_at && <div className="notice warn" style={{ marginBottom: 14 }}>This document is archived.</div>}
      {!d.folder_visible && <div className="notice info" style={{ marginBottom: 14 }}>This document was shared with you individually. You can read and download it.</div>}
      {d.restricted && d.folder_visible && <div className="notice warn" style={{ marginBottom: 14 }}><b>Restricted.</b> Folder access alone does not open this document; only the uploader, document managers and people named below can see it.</div>}
      {d.pending_archive && <div className="notice warn" style={{ marginBottom: 14 }}>An archive request is pending approval.</div>}
      <div className="grid cols-main">
        <section className="card">
          <h2>{d.is_link ? "Google Drive document" : "Preview"}</h2>
          {d.is_link ? <div className="empty"><b>Kept in Google Drive</b>This entry is a link. Opening it takes you to the file in Drive, where Drive&rsquo;s own sharing settings also apply.</div> : d.mime_type === "application/pdf" || d.mime_type === "text/plain" ? <iframe className="preview" src={file} title={`Preview of ${d.title}`} />
            /* eslint-disable-next-line @next/next/no-img-element -- authorised, non-cacheable file route */
            : d.mime_type.startsWith("image/") ? <img className="preview-img" src={file} alt={`Preview of ${d.title}`} />
            : <div className="empty"><b>No preview for this file type</b>Download the file to open it.</div>}
        </section>
        <div className="stack">
          <section className="card">
            <h2>Details</h2>
            <dl className="dl">
              <dt>Area</dt><dd>{d.folder_visible ? <Link href={`/documents?folder=${d.folder_id}`}>{d.folder_path}</Link> : d.folder_path}</dd>
              <dt>Category</dt><dd>{d.category ?? "—"}</dd>
              {!d.is_link && <><dt>File</dt><dd>{d.file_name} · {(d.size_bytes / 1024).toFixed(1)} KB</dd><dt>Version</dt><dd>v{d.current_version}</dd></>}
              <dt>Kept in</dt><dd>{d.is_link ? "Google Drive (linked)" : "Portal development repository"}</dd>
            </dl>
          </section>
          {!d.is_link && <section className="card">
            <h2>Version history</h2>
            <ul className="list">{versions.map((v) => <li key={v.version_no}><a href={`${file}?v=${v.version_no}&download=1`}>v{v.version_no} · {v.file_name}</a><span className="small muted nowrap">{v.uploaded_by_name ?? "—"} · {fmt("datetime", v.uploaded_at)}</span></li>)}</ul>
          </section>}
          {manageable && data.l && (
            <section className="card" id="access">
              <div className="spread"><h2>Individual access</h2>
                <FormButton small label="Add person" spec={{ title: "Individual document access", url: `/api/documents/${d.id}/access`, success: "Access entry saved. It applies immediately.", submitLabel: "Save",
                  intro: "Grant lets a named person read this document even without folder access. Deny blocks a named person even if the folder would allow it. A denial always wins.",
                  fields: [{ name: "user_id", label: "Person", type: "select", options: data.l.users, required: true, wide: true },
                    { name: "effect", label: "Effect", type: "select", required: true, options: [{ value: "grant", label: "Grant read access" }, { value: "deny", label: "Deny access" }] },
                    { name: "reason", label: "Reason", type: "textarea", required: true }] }} initial={{ effect: "grant" }} />
              </div>
              {access.length === 0 ? <p className="muted">No individual entries. Access follows the folder{d.restricted ? " and the restriction" : ""}.</p> : (
                <ul className="list">{access.map((a) => (
                  <li key={a.user_id}>
                    <span><span className={`badge ${a.effect === "grant" ? "ok" : "err"}`}>{a.effect}</span> {a.user_name ?? "Restricted account"}<br /><span className="small muted">{a.reason} · {a.by_name ?? "—"} · {fmt("datetime", a.created_at)}</span></span>
                    <ActionButton small spec={{ label: "Remove", method: "DELETE", url: `/api/documents/${d.id}/access`, body: { user_id: a.user_id }, confirm: "Remove this access entry?", success: "Access entry removed." }} />
                  </li>
                ))}</ul>
              )}
            </section>
          )}
          <section className="card">
            <div className="spread"><h2>Linked records</h2>
              {edit && data.l && <FormButton small label="Link to employee" spec={{ title: "Link document to employee", url: `/api/documents/${d.id}/links`, extra: { entity_type: "employee" }, fields: [{ name: "entity_id", label: "Employee", type: "select", options: data.l.employees, required: true, wide: true }], success: "Document linked.", submitLabel: "Link" }} />}
            </div>
            {links.length === 0 ? <p className="muted">Not linked to any record.</p> : (
              <ul className="list">{links.map((k) => (
                <li key={k.entity_type + k.entity_id}>
                  <span><span className="badge" style={{ marginRight: 6 }}>{k.entity_type.replace("_", " ")}</span>{HREF[k.entity_type] && k.label ? <Link href={HREF[k.entity_type] + k.entity_id}>{k.label}</Link> : k.label ?? "Restricted record"}</span>
                  {edit && <ActionButton small spec={{ label: "Unlink", method: "DELETE", url: `/api/documents/${d.id}/links`, body: { entity_type: k.entity_type, entity_id: k.entity_id }, success: "Link removed." }} />}
                </li>
              ))}</ul>
            )}
          </section>
        </div>
      </div>
    </>
  );
}
