import "server-only";
import type { Db } from "./db";
import type { SessionUser } from "./permissions";

export async function audit(
  db: Db,
  user: Pick<SessionUser, "id" | "email"> | null,
  action: string,
  entityType: string,
  entityId: string | null,
  summary: string,
  changes?: Record<string, unknown> | null,
  ip?: string | null,
) {
  await db.query(
    `insert into audit_log (actor_user_id, actor_label, action, entity_type, entity_id, summary, changes, ip)
     values ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [user?.id ?? null, user?.email ?? null, action, entityType, entityId, summary, changes ? JSON.stringify(changes) : null, ip ?? null],
  );
}

/** Field-level before/after. With `redact`, only the names of changed fields are recorded. */
export function diff(before: Record<string, unknown>, after: Record<string, unknown>, fields: string[], redact = false) {
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    const a = norm(before[f]);
    const b = norm(after[f]);
    if (a !== b) out[f] = redact ? "changed" : { from: before[f] ?? null, to: after[f] ?? null };
  }
  return Object.keys(out).length ? out : null;
}
function norm(v: unknown) {
  if (v === undefined || v === null || v === "") return "";
  if (v instanceof Date) return v.toISOString();
  return typeof v === "object" ? JSON.stringify(v) : String(v);
}
