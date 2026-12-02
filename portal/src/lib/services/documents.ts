import "server-only";
import { createHash } from "node:crypto";
import { z } from "zod";
import { q, one, type Db } from "../db";
import { audit, diff } from "../audit";
import { conflict, forbidden, invalid, notFound, stale } from "../errors";
import { can, type SessionUser } from "../permissions";
import { zOptText, zText } from "../http";
import { ALLOWED_TYPES, storageFor } from "../storage";
import { setting } from "./settings";

export type Folder = { id: string; parent_id: string | null; name: string; path: string; access_module: string; is_frozen: boolean; doc_count: number };
export type Doc = {
  id: string; folder_id: string; folder_path: string; title: string; category: string | null; description: string | null;
  storage_provider: string; current_version: number; version: number; created_at: string; updated_at: string; archived_at: string | null;
  file_name: string; mime_type: string; size_bytes: number; uploaded_at: string; uploaded_by_name: string | null; pending_archive: boolean;
  restricted: boolean; folder_visible: boolean; is_link: boolean;
};

/** Only folders the caller may open are returned (database policy: documents.view AND the owning module). */
export async function listFolders(db: Db) {
  return q<Folder>(db,
    `select f.id, f.parent_id, f.name, f.path, f.access_module, f.is_frozen,
       (select count(*)::int from documents d where d.folder_id = f.id and d.archived_at is null) as doc_count
     from folders f order by f.path`);
}

const DOC = `select d.id, d.folder_id, doc_folder_path(d.id) as folder_path, d.restricted, (f.id is not null) as folder_visible, (d.storage_provider = 'google_drive') as is_link, d.title, d.category, d.description, d.storage_provider, d.current_version,
  d.version, d.created_at, d.updated_at, d.archived_at, v.file_name, v.mime_type, v.size_bytes::int, v.uploaded_at,
  (select display_name from user_directory u where u.id = v.uploaded_by) as uploaded_by_name,
  exists (select 1 from archive_requests r where r.document_id = d.id and r.status = 'pending') as pending_archive
  from documents d left join folders f on f.id = d.folder_id
  join document_versions v on v.document_id = d.id and v.version_no = d.current_version`;

export async function listDocuments(db: Db, opts: { folderId?: string; search?: string; entity?: { type: string; id: string } } = {}) {
  const where = ["d.archived_at is null"];
  const params: unknown[] = [];
  if (opts.folderId) { params.push(opts.folderId); where.push(`d.folder_id = $${params.length}`); }
  if (opts.search) { params.push(`%${opts.search}%`); where.push(`(d.title ilike $${params.length} or d.category ilike $${params.length} or v.file_name ilike $${params.length})`); }
  if (opts.entity) {
    params.push(opts.entity.type, opts.entity.id);
    where.push(`exists (select 1 from document_links l where l.document_id = d.id and l.entity_type = $${params.length - 1} and l.entity_id = $${params.length})`);
  }
  return q<Doc>(db, `${DOC} where ${where.join(" and ")} order by d.title limit 500`, params);
}

export async function getDocument(db: Db, id: string) {
  const d = await one<Doc>(db, `${DOC} where d.id = $1`, [id]);
  if (!d) throw notFound("Document"); // also the answer when the caller is not permitted to know it exists
  const versions = await q<{ version_no: number; file_name: string; size_bytes: number; uploaded_at: string; uploaded_by_name: string | null }>(db,
    `select v.version_no, v.file_name, v.size_bytes::int, v.uploaded_at, (select display_name from user_directory u where u.id = v.uploaded_by) as uploaded_by_name
     from document_versions v where v.document_id = $1 order by v.version_no desc`, [id]);
  const links = await q<{ entity_type: string; entity_id: string; label: string | null }>(db,
    `select l.entity_type, l.entity_id,
       case l.entity_type when 'employee' then (select e.first_name || ' ' || e.last_name || ' (' || e.employee_code || ')' from employees e where e.id = l.entity_id)
         when 'wiki_article' then (select a.title from wiki_articles a where a.id = l.entity_id)
         when 'announcement' then (select a.title from announcements a where a.id = l.entity_id) end as label
     from document_links l where l.document_id = $1`, [id]);
  // Individual access entries are shown only to those who administer this document.
  const access = await q<{ user_id: string; effect: string; reason: string | null; created_at: string; user_name: string | null; by_name: string | null }>(db,
    `select a.user_id, a.effect, a.reason, a.created_at, (select display_name from user_directory u where u.id = a.user_id) as user_name,
       (select display_name from user_directory u where u.id = a.created_by) as by_name
     from document_access a where a.document_id = $1 and app_doc_manageable(a.document_id) order by a.created_at`, [id]);
  const manageable = Boolean((await one<{ ok: boolean }>(db, "select app_doc_manageable($1) as ok", [id]))?.ok);
  return { doc: d, versions, links, access, manageable };
}

async function validateFile(db: Db, file: File) {
  const maxMb = await setting<number>(db, "documents.max_upload_mb", 10);
  if (!file || typeof file === "string" || file.size === 0) throw invalid("Choose a file to upload.", { file: "A file is required." });
  if (file.size > maxMb * 1024 * 1024) throw invalid(`The file is larger than the ${maxMb} MB limit.`, { file: "File too large." });
  const type = ALLOWED_TYPES[file.type];
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  if (!type || !type.ext.includes(ext)) throw invalid("This file type is not allowed. Use PDF, PNG, JPG, TXT, CSV, DOCX or XLSX.", { file: "Unsupported file type." });
  const data = Buffer.from(await file.arrayBuffer());
  return { data, fileName: file.name.replace(/[^\w.\- ()]/g, "_").slice(0, 150), mimeType: file.type };
}

const zFlag = z.union([z.boolean(), z.literal("true"), z.literal("false"), z.literal(""), z.null()]).optional().transform((v) => (v === undefined || v === null || v === "" ? undefined : v === true || v === "true"));
const metaInput = z.object({ title: zText(160), category: zOptText(80), description: zOptText(1000), folder_id: z.uuid(), restricted: zFlag });

/**
 * Upload order: validate → authorise → write to storage → record in the database. If the
 * storage adapter fails nothing is recorded; if the database step fails the stored file is removed.
 */
export async function uploadDocument(db: Db, user: SessionUser, form: FormData) {
  if (!can(user, "documents.create")) throw forbidden();
  const meta = metaInput.parse({ title: form.get("title"), category: form.get("category"), description: form.get("description"), folder_id: form.get("folder_id"), restricted: form.get("restricted") });
  const folder = await one<{ id: string; path: string }>(db, "select id, path from folders where id = $1", [meta.folder_id]);
  if (!folder) throw forbidden("You do not have access to this folder.");
  const dup = await one(db, "select 1 from documents where folder_id = $1 and lower(title) = lower($2) and archived_at is null", [folder.id, meta.title]);
  if (dup) throw conflict("A document with this title already exists in this folder. Upload a new version instead.");
  const file = await validateFile(db, form.get("file") as File);
  const provider = await setting<string>(db, "documents.storage_provider", "local_synthetic");
  const storage = storageFor(provider);
  const ref = await storage.put(file.data, { fileName: file.fileName, mimeType: file.mimeType, folderPath: folder.path });
  try {
    const doc = await one<{ id: string }>(db,
      "insert into documents (folder_id, title, category, description, storage_provider, created_by, restricted) values ($1,$2,$3,$4,$5,$6,$7) returning id",
      [folder.id, meta.title, meta.category, meta.description, storage.provider, user.id, meta.restricted ?? false]);
    if (!doc) throw forbidden();
    await db.query(
      "insert into document_versions (document_id, version_no, storage_ref, file_name, mime_type, size_bytes, sha256, uploaded_by) values ($1,1,$2,$3,$4,$5,$6,$7)",
      [doc.id, ref, file.fileName, file.mimeType, file.data.length, createHash("sha256").update(file.data).digest("hex"), user.id]);
    const linkType = form.get("link_type"), linkId = form.get("link_id");
    if (typeof linkType === "string" && typeof linkId === "string" && linkType && linkId) await linkDocument(db, user, doc.id, { entity_type: linkType, entity_id: linkId });
    await audit(db, user, "create", "document", doc.id, `Uploaded document "${meta.title}" to ${folder.path}`);
    return doc;
  } catch (e) {
    await storage.remove(ref).catch(() => {});
    throw e;
  }
}

export async function replaceDocument(db: Db, user: SessionUser, id: string, form: FormData) {
  if (!can(user, "documents.edit")) throw forbidden();
  const doc = await one<{ id: string; title: string; current_version: number; storage_provider: string; version: number; archived_at: string | null; path: string }>(db,
    "select d.id, d.title, d.current_version, d.storage_provider, d.version, d.archived_at, f.path from documents d join folders f on f.id = d.folder_id where d.id = $1 for update of d", [id]);
  if (!doc) throw notFound("Document");
  if (doc.archived_at) throw conflict("Archived documents cannot be replaced.");
  if (Number(form.get("version")) !== doc.version) throw stale();
  const file = await validateFile(db, form.get("file") as File);
  const storage = storageFor(doc.storage_provider);
  const ref = await storage.put(file.data, { fileName: file.fileName, mimeType: file.mimeType, folderPath: doc.path });
  try {
    const no = doc.current_version + 1;
    await db.query(
      "insert into document_versions (document_id, version_no, storage_ref, file_name, mime_type, size_bytes, sha256, uploaded_by) values ($1,$2,$3,$4,$5,$6,$7,$8)",
      [id, no, ref, file.fileName, file.mimeType, file.data.length, createHash("sha256").update(file.data).digest("hex"), user.id]);
    await db.query("update documents set current_version = $2, version = version + 1, updated_at = now() where id = $1", [id, no]);
    await audit(db, user, "document.replace", "document", id, `Uploaded version ${no} of "${doc.title}"`);
    return { version_no: no };
  } catch (e) {
    await storage.remove(ref).catch(() => {});
    throw e;
  }
}

export async function updateDocument(db: Db, user: SessionUser, id: string, raw: unknown) {
  if (!can(user, "documents.edit")) throw forbidden();
  const { version, ...input } = metaInput.omit({ folder_id: true }).partial().extend({ version: z.number().int().positive() }).parse(raw);
  const before = await one<Record<string, unknown> & { version: number }>(db, "select * from documents where id = $1 and archived_at is null", [id]);
  if (!before) throw notFound("Document");
  if (before.version !== version) throw stale();
  const d = input as Record<string, unknown>;
  const cols = Object.keys(d).filter((c) => d[c] !== undefined);
  // Lifting a restriction widens the audience to everyone with folder access, so it needs documents.manage.
  if (d.restricted === false && before.restricted === true && !can(user, "documents.manage")) throw forbidden("Only a document manager can remove a restriction.");
  if (!cols.length) return { id };
  const after = await one<Record<string, unknown>>(db,
    `update documents set ${cols.map((c, i) => `${c} = $${i + 3}`).join(", ")}, version = version + 1, updated_at = now() where id = $1 and version = $2 returning *`,
    [id, version, ...cols.map((c) => d[c])]);
  if (!after) throw stale();
  const changes = diff(before, after, cols);
  if (changes) await audit(db, user, "update", "document", id, `Updated document details for "${after.title}"`, changes);
  return { id };
}

/** Returns file bytes only after the database confirms the caller may see this document. */
export async function readDocumentFile(db: Db, user: SessionUser, id: string, versionNo?: number) {
  const v = await one<{ storage_ref: string; file_name: string; mime_type: string; storage_provider: string; title: string }>(db,
    `select v.storage_ref, v.file_name, v.mime_type, d.storage_provider, d.title from documents d
     join document_versions v on v.document_id = d.id and v.version_no = coalesce($2, d.current_version) where d.id = $1`, [id, versionNo ?? null]);
  if (!v) throw notFound("Document");
  if (v.storage_provider === "google_drive") {
    // A link document: the file stays in Google Drive, where Drive's own sharing rules also apply.
    await audit(db, user, "document.open", "document", id, `Opened Drive link "${v.title}"`);
    return { redirect: v.storage_ref as string };
  }
  const data = await storageFor(v.storage_provider).get(v.storage_ref);
  await audit(db, user, "document.open", "document", id, `Opened document "${v.title}"`);
  return { data, fileName: v.file_name, mimeType: v.mime_type, inline: ALLOWED_TYPES[v.mime_type]?.inline ?? false };
}

const LINKABLE: Record<string, string> = { employee: "employees", wiki_article: "wiki_articles", announcement: "announcements" };
const linkInput = z.object({ entity_type: z.enum(["employee", "wiki_article", "announcement"]), entity_id: z.uuid() });

export async function linkDocument(db: Db, user: SessionUser, id: string, raw: unknown) {
  if (!can(user, "documents.edit")) throw forbidden();
  const input = linkInput.parse(raw);
  const target = await one(db, `select 1 from ${LINKABLE[input.entity_type]} where id = $1`, [input.entity_id]);
  if (!target) throw notFound("Linked record");
  const row = await one(db, "insert into document_links (document_id, entity_type, entity_id) values ($1,$2,$3) on conflict do nothing returning document_id", [id, input.entity_type, input.entity_id]);
  if (row) await audit(db, user, "document.link", "document", id, `Linked document to ${input.entity_type.replace("_", " ")}`, input);
}

export async function unlinkDocument(db: Db, user: SessionUser, id: string, raw: unknown) {
  if (!can(user, "documents.edit")) throw forbidden();
  const input = linkInput.parse(raw);
  await db.query("delete from document_links where document_id = $1 and entity_type = $2 and entity_id = $3", [id, input.entity_type, input.entity_id]);
  await audit(db, user, "document.unlink", "document", id, `Removed link to ${input.entity_type.replace("_", " ")}`, input);
}

export async function requestArchive(db: Db, user: SessionUser, id: string, reason: string) {
  if (!can(user, "documents.edit")) throw forbidden();
  const doc = await one<{ title: string }>(db, "select title from documents where id = $1 and archived_at is null", [id]);
  if (!doc) throw notFound("Document");
  const row = await one<{ id: string }>(db, "insert into archive_requests (document_id, reason, requested_by) values ($1,$2,$3) returning id", [id, reason, user.id]);
  await audit(db, user, "document.archive_request", "document", id, `Requested archive of "${doc.title}"`, { reason });
  return row;
}

export async function listArchiveRequests(db: Db) {
  return q<{ id: string; document_id: string; title: string; folder_path: string; reason: string; requested_by: string; requested_by_name: string | null; created_at: string }>(db,
    `select r.id, r.document_id, d.title, f.path as folder_path, r.reason, r.requested_by, r.created_at,
       (select display_name from user_directory u where u.id = r.requested_by) as requested_by_name
     from archive_requests r join documents d on d.id = r.document_id join folders f on f.id = d.folder_id
     where r.status = 'pending' order by r.created_at`);
}

export async function decideArchive(db: Db, user: SessionUser, requestId: string, approve: boolean) {
  if (!can(user, "documents.archive")) throw forbidden();
  const r = await one<{ document_id: string; requested_by: string }>(db, "select document_id, requested_by from archive_requests where id = $1 and status = 'pending' for update", [requestId]);
  if (!r) throw notFound("Archive request");
  if (approve && r.requested_by === user.id && (await setting<boolean>(db, "approvals.require_second_person", true))) {
    throw forbidden("Approval must come from someone other than the requester.");
  }
  await db.query("update archive_requests set status = $2, decided_by = $3, decided_at = now() where id = $1", [requestId, approve ? "approved" : "rejected", user.id]);
  if (approve) {
    const done = await db.query("update documents set archived_at = now(), version = version + 1 where id = $1 and archived_at is null", [r.document_id]);
    if (!done.rowCount) throw forbidden("You do not have access to archive this document. Nothing was changed.");
  }
  await audit(db, user, approve ? "document.archive" : "document.archive_rejected", "document", r.document_id, approve ? "Archived document (request approved)" : "Archive request rejected");
}

// ───────── Individual document authorisation ─────────
const accessInput = z.object({ user_id: z.uuid(), effect: z.enum(["grant", "deny"]), reason: z.string().trim().min(3, "Give a reason").max(300) });

/**
 * Grants or denies one person access to one document, on top of the folder rules. A denial
 * always wins. The administrator must be able to see the document and its folder themselves.
 */
export async function setDocumentAccess(db: Db, user: SessionUser, id: string, raw: unknown) {
  if (!can(user, "documents.manage")) throw forbidden();
  const i = accessInput.parse(raw);
  const doc = await one<{ title: string; ok: boolean }>(db, "select title, app_doc_manageable(id) as ok from documents where id = $1 and archived_at is null", [id]);
  if (!doc) throw notFound("Document");
  if (!doc.ok) throw forbidden("You can only manage access to documents in folders you can open.");
  const target = await one<{ display_name: string }>(db, "select display_name from user_directory where id = $1", [i.user_id]);
  if (!target) throw invalid("Person not found.", { user_id: "Choose a portal user you administer." });
  await db.query("delete from document_access where document_id = $1 and user_id = $2", [id, i.user_id]);
  await db.query("insert into document_access (document_id, user_id, effect, reason, created_by) values ($1,$2,$3,$4,$5)", [id, i.user_id, i.effect, i.reason, user.id]);
  await audit(db, user, i.effect === "grant" ? "document.access_granted" : "document.access_denied", "document", id,
    `${i.effect === "grant" ? "Granted" : "Denied"} ${target.display_name} individual access to "${doc.title}"`, { user_id: i.user_id, effect: i.effect, reason: i.reason });
}

export async function removeDocumentAccess(db: Db, user: SessionUser, id: string, raw: unknown) {
  if (!can(user, "documents.manage")) throw forbidden();
  const i = accessInput.pick({ user_id: true }).parse(raw);
  const doc = await one<{ title: string; ok: boolean }>(db, "select title, app_doc_manageable(id) as ok from documents where id = $1", [id]);
  if (!doc) throw notFound("Document");
  if (!doc.ok) throw forbidden("You can only manage access to documents in folders you can open.");
  const gone = await db.query("delete from document_access where document_id = $1 and user_id = $2", [id, i.user_id]);
  if (!gone.rowCount) throw notFound("Access entry");
  await audit(db, user, "document.access_removed", "document", id, `Removed an individual access entry on "${doc.title}"`, { user_id: i.user_id });
}

// ───────── Link to a Google Drive file (the standard for business documents) ─────────
const DRIVE_URL = /^https:\/\/(drive|docs)\.google\.com\/[^\s]+$/;
const driveLinkInput = metaInput.extend({ url: z.string().trim().max(500).regex(DRIVE_URL, "Enter a Google Drive or Google Docs link (https://drive.google.com/… or https://docs.google.com/…)") });

/**
 * Registers a document by reference. Nothing is copied: the portal stores the link, its
 * classification and who may see it. No connection to Google Drive is made, and the file's
 * Drive permissions are neither read nor changed.
 */
export async function addDocumentLink(db: Db, user: SessionUser, raw: unknown) {
  if (!can(user, "documents.create")) throw forbidden();
  const i = driveLinkInput.parse(raw);
  const folder = await one<{ id: string; path: string }>(db, "select id, path from folders where id = $1", [i.folder_id]);
  if (!folder) throw forbidden("You do not have access to this folder.");
  const doc = await one<{ id: string }>(db,
    "insert into documents (folder_id, title, category, description, storage_provider, created_by, restricted) values ($1,$2,$3,$4,'google_drive',$5,$6) returning id",
    [folder.id, i.title, i.category, i.description, user.id, i.restricted ?? false]);
  if (!doc) throw forbidden();
  await db.query(
    "insert into document_versions (document_id, version_no, storage_ref, file_name, mime_type, size_bytes, sha256, uploaded_by) values ($1,1,$2,'Google Drive link','text/uri-list',0,$3,$4)",
    [doc.id, i.url, createHash("sha256").update(i.url).digest("hex"), user.id]);
  await audit(db, user, "create", "document", doc.id, `Added Drive link "${i.title}" to ${folder.path}`);
  return doc;
}
