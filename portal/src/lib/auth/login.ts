import "server-only";
import type { NextRequest } from "next/server";
import { sys, tx } from "../db";
import { audit } from "../audit";
import { AppError } from "../errors";
import { clientIp } from "../http";
import { authorizeAccount, IdentityError, type PortalAccount, type VerifiedIdentity } from "./identity";
import { startSession } from "./session";

/**
 * Synthetic sign-in is disabled in production builds: NODE_ENV is fixed to "production" at
 * build time, so this is always false there regardless of the K2N_DEV_AUTH variable.
 */
export function devAuthEnabled(): boolean {
  return process.env.NODE_ENV !== "production" && process.env.K2N_DEV_AUTH === "1";
}

export function googleConfig() {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const base = process.env.K2N_BASE_URL;
  if (!clientId || !clientSecret || !base) return null;
  return {
    clientId, clientSecret,
    allowedDomain: (process.env.K2N_ALLOWED_HD || "key2nesthomeloans.com").toLowerCase(),
    redirectUri: new URL("/api/auth/google/callback", base).toString(),
  };
}

export async function recordDenied(reason: string, req: NextRequest, email?: string) {
  await tx(null, (db) => audit(db, null, "auth.denied", "session", null, `Sign-in denied: ${reason}`, email ? { email } : null, clientIp(req))).catch(() => {});
}

/** Matches a verified identity to an approved, active portal account and opens a session. */
export async function completeLogin(identity: VerifiedIdentity, req: NextRequest, opts: { bindSubject: boolean }) {
  const [account] = await sys<PortalAccount>("select * from auth_find_user($1,$2)", [opts.bindSubject ? identity.sub : null, identity.email]);
  let ok: PortalAccount;
  try {
    ok = authorizeAccount(opts.bindSubject ? identity : { ...identity, sub: account?.google_sub ?? identity.sub }, account ?? null);
  } catch (e) {
    if (e instanceof IdentityError) {
      await recordDenied(e.reason, req, identity.email);
      if (!opts.bindSubject) throw new AppError(403, "access_denied", "Access denied. This account is not an approved, active portal user.");
    }
    throw e;
  }
  await startSession(ok.id, opts.bindSubject ? identity.sub : null, clientIp(req), req.headers.get("user-agent"));
  await tx(ok.id, (db) => audit(db, { id: ok.id, email: ok.email }, "auth.login", "session", null, `Signed in${opts.bindSubject ? " with Google" : " (development fixture)"}`, null, clientIp(req)));
}
