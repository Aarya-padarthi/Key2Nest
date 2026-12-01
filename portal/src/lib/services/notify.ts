import "server-only";
import { one, type Db } from "../db";
import { audit } from "../audit";
import { forbidden, notFound } from "../errors";
import { can, type SessionUser } from "../permissions";

/**
 * Outbound notification adapter. The only adapter that exists is the local test outbox:
 * messages are recorded for review and never leave the portal. A real email/chat adapter
 * requires separate authorisation.
 */
type Message = { channel: "email" | "chat"; recipient: string; subject: string; body: string; sourceType?: string; sourceId?: string };
export type Delivery = { ok: boolean; error?: string };

async function deliver(db: Db): Promise<Delivery> {
  const mode = await one<{ s: string | null }>(db, "select integration_status('notifications_email') as s");
  // The `error` state lets administrators rehearse an outage and the retry path.
  if (mode?.s === "error") return { ok: false, error: "Notification adapter unavailable" };
  if (mode?.s !== "test_adapter") return { ok: false, error: "No notification adapter is connected" };
  return { ok: true };
}

/** Records the message and its true delivery outcome; callers surface a failure to the user. */
export async function queueNotification(db: Db, m: Message): Promise<Delivery> {
  const res = await deliver(db);
  await db.query(
    `insert into outbox (channel, recipient, subject, body, source_type, source_id, status, attempts, last_error)
     values ($1,$2,$3,$4,$5,$6,$7,1,$8)`,
    [m.channel, m.recipient, m.subject, m.body.slice(0, 5000), m.sourceType ?? null, m.sourceId ?? null, res.ok ? "captured" : "failed", res.error ?? null]);
  return res;
}

export async function retryOutbox(db: Db, user: SessionUser, id: string) {
  if (!can(user, "admin.edit")) throw forbidden();
  const row = await one<{ id: string; status: string; subject: string }>(db, "select id, status, subject from outbox where id = $1 for update", [id]);
  if (!row) throw notFound("Outbox message");
  if (row.status === "captured") return { ok: true }; // idempotent: already delivered to the test outbox
  const res = await deliver(db);
  await db.query("update outbox set status = $2, attempts = attempts + 1, last_error = $3, updated_at = now() where id = $1", [id, res.ok ? "captured" : "failed", res.error ?? null]);
  await audit(db, user, "outbox.retry", "outbox", id, `Retried notification "${row.subject}" — ${res.ok ? "captured" : "failed"}`);
  return res;
}
