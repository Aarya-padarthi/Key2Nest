import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { tx, sys, type Db } from "./db";
import { AppError, forbidden, unauthenticated, invalid } from "./errors";
import { can, type Perm, type SessionUser } from "./permissions";
import { SESSION_COOKIE, userFromToken } from "./auth/session";
import { audit } from "./audit";

export type Ctx<B, P> = { user: SessionUser; db: Db; body: B; params: P; req: NextRequest; ip: string | null; url: URL };

type Opts<B> = {
  /** Permission required (all listed). `null` means any authenticated user; record-level rules apply in the service and database. */
  perm: Perm | Perm[] | null;
  schema?: z.ZodType<B>;
  rate?: { limit: number; windowSeconds: number };
};

export function clientIp(req: NextRequest): string | null {
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || null;
}

export function sameOrigin(req: NextRequest): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return req.headers.get("sec-fetch-site") !== "cross-site";
  try {
    return new URL(origin).host === req.headers.get("host");
  } catch {
    return false;
  }
}

export async function rateLimited(bucket: string, limit: number, windowSeconds: number): Promise<boolean> {
  const [r] = await sys<{ rate_limit_hit: number }>("select rate_limit_hit($1,$2)", [bucket, windowSeconds]);
  return r.rate_limit_hit > limit;
}

export function errorResponse(e: unknown): NextResponse {
  const headers = { "Cache-Control": "no-store" };
  if (e instanceof AppError) {
    return NextResponse.json({ error: { code: e.code, message: e.message, fields: e.fields } }, { status: e.status, headers });
  }
  if (e instanceof z.ZodError) {
    const fields: Record<string, string> = {};
    for (const i of e.issues) fields[i.path.join(".") || "_"] ??= i.message;
    return NextResponse.json({ error: { code: "invalid", message: "Please correct the highlighted fields.", fields } }, { status: 422, headers });
  }
  const pg = e as { code?: string; constraint?: string; message?: string };
  if (pg?.code === "23505") {
    return NextResponse.json(
      { error: { code: "duplicate", message: DUPLICATES[pg.constraint ?? ""] ?? "A matching record already exists." } },
      { status: 409, headers },
    );
  }
  if (pg?.code === "42501") {
    return NextResponse.json({ error: { code: "forbidden", message: "You do not have permission to do this." } }, { status: 403, headers });
  }
  if (pg?.code === "23503" || pg?.code === "23514" || pg?.code === "22P02") {
    return NextResponse.json({ error: { code: "invalid", message: "The request refers to invalid or missing data." } }, { status: 422, headers });
  }
  // Unexpected failure: log details server-side only, return a reference the user can quote.
  const ref = Math.random().toString(36).slice(2, 10);
  console.error(`[k2n] error ${ref}`, e);
  return NextResponse.json(
    { error: { code: "server_error", message: `The operation failed and nothing was saved. Reference: ${ref}` } },
    { status: 500, headers },
  );
}

const DUPLICATES: Record<string, string> = {
  employees_work_email_uq: "An employee with this work email already exists.",
  employees_nmls_uq: "An employee with this NMLS ID already exists.",
  portal_users_email_uq: "A portal user with this email already exists.",
  portal_users_employee_id_key: "This employee already has a portal account.",
  wiki_articles_slug_key: "An article with this title already exists.",
  documents_title_uq: "A document with this title already exists in this folder.",
  company_licences_uq: "This company licence (state and type) is already recorded.",
  mlo_licences_uq: "This licence (employee, state and type) is already recorded.",
  training_records_uq: "This training record already exists for the employee.",
  loans_lead_id_key: "This lead has already been converted to a loan.",
  lenders_name_uq: "A lender with this name already exists.",
  devices_tag_uq: "A device with this asset tag already exists.",
  compensation_uq: "A matching compensation record already exists for this period.",
  reconciliation_uq: "A reconciliation item already exists for this type and period.",
  employee_system_access_uq: "This system access is already recorded for the employee.",
  archive_requests_pending_uq: "An archive request is already pending for this document.",
  workflow_templates_name_key: "A workflow with this name already exists.",
  workflow_template_stages_template_id_stage_key_key: "A stage with this key already exists in the workflow.",
  training_requirements_name_key: "A training requirement with this name already exists.",
};

/** Wraps an API handler with authentication, CSRF, authorization, validation and a transaction. */
export function api<B = undefined, P = Record<string, string>>(opts: Opts<B>, fn: (c: Ctx<B, P>) => Promise<unknown>) {
  return async (req: NextRequest, route: { params: Promise<P> }): Promise<Response> => {
    try {
      const mutating = !["GET", "HEAD"].includes(req.method);
      if (mutating && !sameOrigin(req)) throw forbidden("Cross-origin request rejected.");
      const user = await userFromToken(req.cookies.get(SESSION_COOKIE)?.value);
      if (!user) throw unauthenticated();
      if (mutating) {
        const sent = Buffer.from(req.headers.get("x-csrf-token") ?? "");
        const expected = Buffer.from(user.csrf);
        if (sent.length !== expected.length || !timingSafeEqual(sent, expected)) throw forbidden("Security token missing or expired. Reload the page and try again.");
      }
      const ip = clientIp(req);
      const needed = opts.perm === null ? [] : Array.isArray(opts.perm) ? opts.perm : [opts.perm];
      if (!needed.every((p) => can(user, p))) {
        await tx(user.id, (db) => audit(db, user, "access.denied", "api", null, `${req.method} ${new URL(req.url).pathname}`, null, ip)).catch(() => {});
        throw forbidden();
      }
      if (opts.rate && (await rateLimited(`${user.id}:${new URL(req.url).pathname}`, opts.rate.limit, opts.rate.windowSeconds))) {
        throw new AppError(429, "rate_limited", "Too many requests. Please wait and try again.");
      }
      let body = undefined as B;
      if (opts.schema) {
        let raw: unknown;
        try {
          raw = await req.json();
        } catch {
          throw invalid("Request body must be valid JSON.");
        }
        body = opts.schema.parse(raw);
      }
      const params = await route.params;
      const result = await tx(user.id, (db) => fn({ user, db, body, params, req, ip, url: new URL(req.url) }));
      if (result instanceof Response) return result;
      return NextResponse.json({ data: result ?? null }, { headers: { "Cache-Control": "no-store" } });
    } catch (e) {
      return errorResponse(e);
    }
  };
}

/** Common request fragments. */
export const zId = z.uuid();
export const zVersion = z.number().int().positive();
export const zDate = z.union([z.iso.date(), z.literal(""), z.null()]).optional().transform((v) => v || null);
export const zText = (max = 200) => z.string().trim().min(1, "Required").max(max);
export const zOptText = (max = 2000) => z.union([z.string().trim().max(max), z.null()]).optional().transform((v) => v || null);
export const zOptId = z.union([z.uuid(), z.literal(""), z.null()]).optional().transform((v) => v || null);
