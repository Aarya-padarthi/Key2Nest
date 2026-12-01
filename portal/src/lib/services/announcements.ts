import "server-only";
import { z } from "zod";
import { q, one, type Db } from "../db";
import { audit } from "../audit";
import { conflict, forbidden, invalid, notFound, stale } from "../errors";
import { can, type SessionUser } from "../permissions";
import { zOptText, zText } from "../http";
import { secondPersonRequired } from "./settings";
import { queueNotification } from "./notify";

export const announcementInput = z.object({
  title: zText(160),
  body: z.string().trim().min(1, "Required").max(20_000),
  audience: z.enum(["company", "department"]).default("company"),
  audience_department: zOptText(80),
  is_important: z.boolean().default(false),
  requires_ack: z.boolean().default(false),
  publish_at: z.union([z.iso.datetime({ offset: true }), z.iso.datetime({ local: true }), z.literal(""), z.null()]).optional().transform((v) => v || null),
}).refine((v) => v.audience === "company" || v.audience_department, { path: ["audience_department"], message: "Choose a department" });

export type Announcement = {
  id: string; title: string; body: string; audience: string; audience_department: string | null; is_important: boolean;
  requires_ack: boolean; status: string; effective_status: string; publish_at: string | null; published_at: string | null;
  created_by: string; author_name: string | null; submitted_by: string | null; version: number; created_at: string;
  acked: boolean; ack_count: number;
};

const SELECT = `select a.id, a.title, a.body, a.audience, a.audience_department, a.is_important, a.requires_ack, a.status,
  case when a.status = 'scheduled' and a.publish_at <= now() then 'published' else a.status end as effective_status,
  a.publish_at, coalesce(a.published_at, a.publish_at) as published_at, a.created_by, a.submitted_by, a.version, a.created_at,
  (select display_name from user_directory u where u.id = a.created_by) as author_name,
  exists (select 1 from announcement_acks k where k.announcement_id = a.id and k.user_id = app_uid()) as acked,
  (select count(*)::int from announcement_acks k where k.announcement_id = a.id) as ack_count
  from announcements a`;

const LIVE = `(a.status = 'published' or (a.status = 'scheduled' and a.publish_at <= now()))`;

/** The reader feed: live announcements addressed to the company or the reader's department. */
export async function feed(db: Db, limit = 50) {
  return q<Announcement>(db,
    `${SELECT} where ${LIVE} and (a.audience = 'company' or a.audience_department = app_dept())
     order by a.is_important desc, coalesce(a.published_at, a.publish_at) desc limit $1`, [limit]);
}
export async function manageList(db: Db) {
  return q<Announcement>(db, `${SELECT} order by a.created_at desc limit 300`);
}
export async function getAnnouncement(db: Db, id: string) {
  const a = await one<Announcement>(db, `${SELECT} where a.id = $1`, [id]);
  if (!a) throw notFound("Announcement");
  return a;
}

export async function createAnnouncement(db: Db, user: SessionUser, raw: unknown) {
  if (!can(user, "announcements.create")) throw forbidden();
  const i = announcementInput.parse(raw);
  const row = await one<{ id: string }>(db,
    `insert into announcements (title, body, audience, audience_department, is_important, requires_ack, publish_at, created_by)
     values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`,
    [i.title, i.body, i.audience, i.audience === "department" ? i.audience_department : null, i.is_important, i.requires_ack, i.publish_at, user.id]);
  if (!row) throw forbidden();
  await audit(db, user, "create", "announcement", row.id, `Created draft announcement "${i.title}"`);
  return row;
}

export async function updateAnnouncement(db: Db, user: SessionUser, id: string, raw: unknown) {
  const { version, ...rest } = z.object({ version: z.number().int().positive() }).loose().parse(raw);
  const i = announcementInput.parse(rest);
  const before = await one<{ version: number; status: string; created_by: string }>(db, "select version, status, created_by from announcements where id = $1", [id]);
  if (!before) throw notFound("Announcement");
  if (!can(user, "announcements.edit") && !(can(user, "announcements.create") && before.created_by === user.id)) throw forbidden();
  if (before.version !== version) throw stale();
  if (before.status !== "draft") throw conflict("Only drafts can be edited. Return the announcement to draft first.");
  const row = await one(db,
    `update announcements set title=$3, body=$4, audience=$5, audience_department=$6, is_important=$7, requires_ack=$8, publish_at=$9,
       version = version + 1, updated_at = now() where id = $1 and version = $2 returning id`,
    [id, version, i.title, i.body, i.audience, i.audience === "department" ? i.audience_department : null, i.is_important, i.requires_ack, i.publish_at]);
  if (!row) throw stale();
  await audit(db, user, "update", "announcement", id, `Edited announcement "${i.title}"`);
  return { id };
}

const ACTIONS = {
  submit: { from: ["draft"] }, approve: { from: ["in_review"] }, reject: { from: ["in_review"] },
  archive: { from: ["draft", "in_review", "scheduled", "published"] },
} as const;

export async function announcementAction(db: Db, user: SessionUser, id: string, input: { action: keyof typeof ACTIONS; version: number }) {
  const a = await one<{ id: string; title: string; body: string; status: string; version: number; created_by: string; submitted_by: string | null; publish_at: Date | null; audience: string; audience_department: string | null }>(
    db, "select * from announcements where id = $1", [id]);
  if (!a) throw notFound("Announcement");
  const own = a.created_by === user.id && can(user, "announcements.create");
  const allowed = { submit: can(user, "announcements.edit") || own, approve: can(user, "announcements.approve"), reject: can(user, "announcements.approve"), archive: can(user, "announcements.archive") || can(user, "announcements.approve") }[input.action];
  if (!allowed) throw forbidden();
  if (a.version !== input.version) throw stale();
  if (!(ACTIONS[input.action].from as readonly string[]).includes(a.status)) throw conflict(`This announcement is ${a.status.replace("_", " ")} and cannot be changed this way.`);
  if (input.action === "approve" && a.submitted_by === user.id && (await secondPersonRequired(db))) {
    throw forbidden("Approval must come from someone other than the person who submitted the announcement.");
  }
  const scheduled = input.action === "approve" && a.publish_at !== null && a.publish_at.getTime() > Date.now();
  const to = { submit: "in_review", approve: scheduled ? "scheduled" : "published", reject: "draft", archive: "archived" }[input.action];
  const row = await one(db,
    `update announcements set status = $3, version = version + 1, updated_at = now(),
       submitted_by = case when $4 = 'submit' then $5::uuid when $4 = 'reject' then null else submitted_by end,
       approved_by = case when $4 = 'approve' then $5::uuid else approved_by end,
       published_at = case when $3 = 'published' then now() else published_at end
     where id = $1 and version = $2 returning id`, [id, input.version, to, input.action, user.id]);
  if (!row) throw stale();
  await audit(db, user, `announcement.${input.action}`, "announcement", id, `Announcement "${a.title}" → ${to.replace("_", " ")}`);
  if (input.action === "submit") {
    await db.query(
      `insert into notifications (user_id, title, body, href) select u.id, 'Announcement awaiting approval', $1, '/approvals' from user_directory u
       where u.id <> $2 and exists (select 1 from role_permissions p where p.role = u.role and p.module = 'announcements' and p.action = 'approve')`, [a.title, user.id]);
  }
  if (to === "published") {
    // In-app notifications plus the notification adapter (local test outbox in development — nothing is transmitted).
    const recipients = await q<{ id: string }>(db,
      `select u.id from user_directory u left join employees e on e.id = u.employee_id
       where $1 = 'company' or e.department = $2`, [a.audience, a.audience_department]);
    for (const r of recipients) {
      await db.query("insert into notifications (user_id, title, body, href) values ($1,$2,$3,$4)", [r.id, `Announcement: ${a.title}`, null, `/announcements/${id}`]);
    }
    const delivery = await queueNotification(db, { channel: "email", recipient: a.audience === "company" ? "all-staff (distribution list not configured)" : `${a.audience_department} department`, subject: a.title, body: a.body, sourceType: "announcement", sourceId: id });
    return { status: to, notification: delivery.ok ? "captured_in_test_outbox" : "failed", notification_error: delivery.error ?? null };
  }
  return { status: to };
}

export async function acknowledge(db: Db, user: SessionUser, id: string) {
  const a = await one<{ requires_ack: boolean }>(db, `select a.requires_ack from announcements a where a.id = $1 and ${LIVE}`, [id]);
  if (!a) throw notFound("Announcement");
  if (!a.requires_ack) throw invalid("This announcement does not require acknowledgment.");
  await db.query("insert into announcement_acks (announcement_id, user_id) values ($1,$2) on conflict do nothing", [id, user.id]);
  await audit(db, user, "announcement.ack", "announcement", id, "Acknowledged announcement");
}
