import "server-only";
import { z } from "zod";
import { q, one, type Db } from "../db";
import { audit } from "../audit";
import { conflict, forbidden, notFound, stale } from "../errors";
import { can, type SessionUser } from "../permissions";
import { zDate, zOptText, zText } from "../http";
import { secondPersonRequired } from "./settings";

export const articleInput = z.object({
  title: zText(160),
  category: zText(80),
  tags: z.array(z.string().trim().toLowerCase().min(1).max(30)).max(12).default([]),
  summary: zOptText(400),
  body: z.string().max(100_000).default(""),
  /** Who may read the article once published. Unclassified content is never shown to readers. */
  audience: z.enum(["unclassified", "general", "management"]).default("unclassified"),
  last_reviewed_on: zDate,
  next_review_on: zDate,
  note: zOptText(200),
});

export type Article = {
  id: string; slug: string; title: string; category: string; tags: string[]; summary: string | null; body: string; audience: string;
  status: string; owner_id: string; owner_name: string | null; submitted_by: string | null; approved_by: string | null;
  published_at: string | null; last_reviewed_on: string | null; next_review_on: string | null; version: number; updated_at: string;
};

const SELECT = `select a.id, a.slug, a.title, a.category, a.tags, a.summary, a.body, a.audience, a.status, a.owner_id, a.submitted_by, a.approved_by,
  a.published_at, a.last_reviewed_on::text, a.next_review_on::text, a.version, a.updated_at,
  (select display_name from user_directory u where u.id = a.owner_id) as owner_name from wiki_articles a`;

const slugify = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80) || "article";

/** Readers get published articles only; the database policy enforces the same rule. */
export async function listArticles(db: Db, user: SessionUser, opts: { manage?: boolean } = {}) {
  const editor = can(user, "wiki.edit") || can(user, "wiki.approve");
  const where = opts.manage && editor ? "" : "where a.status = 'published'";
  return q<Article>(db, `${SELECT} ${where} order by a.category, a.title`);
}

export async function getArticle(db: Db, slug: string) {
  const a = await one<Article>(db, `${SELECT} where a.slug = $1`, [slug]);
  if (!a) throw notFound("Article");
  return a;
}

export async function relatedArticles(db: Db, a: Article) {
  return q<{ slug: string; title: string; category: string }>(db,
    `select slug, title, category from wiki_articles
     where status = 'published' and id <> $1 and (tags && $2::text[] or category = $3)
     order by (tags && $2::text[]) desc, title limit 5`, [a.id, a.tags, a.category]);
}

async function snapshot(db: Db, user: SessionUser, id: string, note: string | null) {
  await db.query(
    `insert into wiki_versions (article_id, version_no, title, body, status, edited_by, note)
     select id, version, title, body, status, $2, $3 from wiki_articles where id = $1`, [id, user.id, note]);
}

export async function createArticle(db: Db, user: SessionUser, raw: unknown) {
  if (!can(user, "wiki.create")) throw forbidden();
  const { note, ...input } = articleInput.parse(raw);
  const a = await one<{ id: string; slug: string }>(db,
    `insert into wiki_articles (slug, title, category, tags, summary, body, last_reviewed_on, next_review_on, owner_id, audience)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id, slug`,
    [slugify(input.title), input.title, input.category, input.tags, input.summary, input.body, input.last_reviewed_on, input.next_review_on, user.id, input.audience]);
  if (!a) throw forbidden();
  await snapshot(db, user, a.id, note ?? "Created");
  await audit(db, user, "create", "wiki_article", a.id, `Created draft article "${input.title}"`);
  return a;
}

/** Editing published content returns it to draft so every published version has been approved. */
export async function updateArticle(db: Db, user: SessionUser, id: string, raw: unknown) {
  if (!can(user, "wiki.edit")) throw forbidden();
  const sent = (raw ?? {}) as Record<string, unknown>;
  const { version, note, ...input } = articleInput.partial().extend({ version: z.number().int().positive() }).parse(raw);
  const before = await one<Article>(db, `${SELECT} where a.id = $1`, [id]);
  if (!before) throw notFound("Article");
  if (before.version !== version) throw stale();
  if (before.status === "archived") throw conflict("Archived articles cannot be edited.");
  const d = input as Record<string, unknown>;
  const cols = Object.keys(d).filter((c) => c in sent && d[c] !== undefined);
  const contentChanged = ["title", "body", "summary", "category", "tags", "audience"].some((c) => cols.includes(c) && JSON.stringify(d[c]) !== JSON.stringify((before as Record<string, unknown>)[c]));
  const a = await one<{ slug: string; status: string }>(db,
    `update wiki_articles set ${cols.map((c, i) => `${c} = $${i + 3}`).concat([
      "version = version + 1", "updated_at = now()",
      contentChanged ? "status = 'draft', approved_by = null, submitted_by = null" : "status = status",
    ]).join(", ")} where id = $1 and version = $2 returning slug, status`,
    [id, version, ...cols.map((c) => d[c])]);
  if (!a) throw stale();
  await snapshot(db, user, id, note ?? null);
  await audit(db, user, "update", "wiki_article", id, `Edited article "${input.title ?? before.title}"${contentChanged && before.status === "published" ? " (returned to draft pending approval)" : ""}`, { fields: cols });
  return a;
}

const ACTIONS = {
  submit: { perm: "wiki.edit", from: ["draft"], to: "in_review" },
  approve: { perm: "wiki.approve", from: ["in_review"], to: "published" },
  reject: { perm: "wiki.approve", from: ["in_review"], to: "draft" },
  archive: { perm: "wiki.archive", from: ["draft", "in_review", "published"], to: "archived" },
  restore: { perm: "wiki.archive", from: ["archived"], to: "draft" },
} as const;

export async function articleAction(db: Db, user: SessionUser, id: string, input: { action: keyof typeof ACTIONS; version: number }) {
  const act = ACTIONS[input.action];
  if (!can(user, act.perm)) throw forbidden();
  const before = await one<Article>(db, `${SELECT} where a.id = $1`, [id]);
  if (!before) throw notFound("Article");
  if (before.version !== input.version) throw stale();
  if (!(act.from as readonly string[]).includes(before.status)) throw conflict(`This article is ${before.status.replace("_", " ")} and cannot be changed this way.`);
  if ((input.action === "approve" || input.action === "submit") && before.audience === "unclassified") {
    throw conflict("Classify the audience (general or management) before this article can be submitted or published.");
  }
  if (input.action === "approve" && before.submitted_by === user.id && (await secondPersonRequired(db))) {
    throw forbidden("Approval must come from someone other than the person who submitted the article.");
  }
  const a = await one(db,
    `update wiki_articles set status = $3, version = version + 1, updated_at = now(),
       submitted_by = case when $4 = 'submit' then $5::uuid when $4 in ('reject','restore') then null else submitted_by end,
       approved_by = case when $4 = 'approve' then $5::uuid else null end,
       published_at = case when $4 = 'approve' then now() else published_at end,
       last_reviewed_on = case when $4 = 'approve' then current_date else last_reviewed_on end
     where id = $1 and version = $2 returning id`, [id, input.version, act.to, input.action, user.id]);
  if (!a) throw stale();
  await snapshot(db, user, id, input.action);
  await audit(db, user, `wiki.${input.action}`, "wiki_article", id, `Article "${before.title}" → ${act.to.replace("_", " ")}`);
  if (input.action === "submit") {
    await db.query("select notify_permission_holders('wiki','approve','Article awaiting approval',$1,'/approvals')", [before.title]);
  }
  return { slug: before.slug, status: act.to };
}

export async function articleVersions(db: Db, id: string) {
  return q<{ version_no: number; title: string; status: string; edited_at: string; note: string | null; editor: string | null }>(db,
    `select v.version_no, v.title, v.status, v.edited_at, v.note, (select display_name from user_directory u where u.id = v.edited_by) as editor
     from wiki_versions v where v.article_id = $1 order by v.version_no desc limit 50`, [id]);
}

export async function addFeedback(db: Db, user: SessionUser, articleId: string, body: string) {
  const row = await one<{ id: string }>(db, "insert into wiki_feedback (article_id, body, created_by) values ($1,$2,$3) returning id", [articleId, body, user.id]);
  if (!row) throw notFound("Article");
  await audit(db, user, "wiki.feedback", "wiki_article", articleId, "Submitted a correction request");
  return row;
}

export async function listFeedback(db: Db, articleId?: string) {
  return q<{ id: string; article_id: string; body: string; status: string; created_at: string; author: string | null; title: string; slug: string }>(db,
    `select f.id, f.article_id, f.body, f.status, f.created_at, (select display_name from user_directory u where u.id = f.created_by) as author, a.title, a.slug
     from wiki_feedback f join wiki_articles a on a.id = f.article_id
     where ($1::uuid is null or f.article_id = $1) order by (f.status = 'open') desc, f.created_at desc limit 200`, [articleId ?? null]);
}

export async function resolveFeedback(db: Db, user: SessionUser, id: string, status: "resolved" | "dismissed") {
  if (!can(user, "wiki.edit")) throw forbidden();
  const row = await one<{ article_id: string }>(db, "update wiki_feedback set status = $2, resolved_by = $3 where id = $1 and status = 'open' returning article_id", [id, status, user.id]);
  if (!row) throw notFound("Feedback");
  await audit(db, user, "wiki.feedback." + status, "wiki_article", row.article_id, `Correction request ${status}`);
}

/** Future integration point for a knowledge assistant. Deliberately unimplemented: no content leaves the portal. */
export interface KnowledgeAssistantAdapter {
  answer(question: string, permittedArticleIds: string[]): Promise<{ answer: string; sources: string[] }>;
}
export const knowledgeAssistant: KnowledgeAssistantAdapter | null = null;
