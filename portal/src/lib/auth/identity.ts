import { jwtVerify, createRemoteJWKSet, type JWTPayload, type JWTVerifyGetKey } from "jose";

/**
 * Google identity validation. Kept free of framework/database imports so the exact
 * production logic is exercised by the automated tests with locally signed tokens.
 */
export const GOOGLE_ISSUERS = ["https://accounts.google.com", "accounts.google.com"];
const GOOGLE_JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs";

export class IdentityError extends Error {
  constructor(public reason: string) {
    super(reason);
  }
}

export type VerifiedIdentity = { sub: string; email: string; name: string; hd: string };

let googleKeys: JWTVerifyGetKey | undefined;

export async function verifyGoogleIdToken(
  idToken: string,
  opts: { clientId: string; allowedDomain: string; nonce?: string; keys?: JWTVerifyGetKey },
): Promise<VerifiedIdentity> {
  if (!opts.clientId) throw new IdentityError("not_configured");
  const keys = opts.keys ?? (googleKeys ??= createRemoteJWKSet(new URL(GOOGLE_JWKS_URL)));
  let payload: JWTPayload;
  try {
    // Signature, issuer, audience and expiry are verified here.
    ({ payload } = await jwtVerify(idToken, keys, {
      issuer: GOOGLE_ISSUERS,
      audience: opts.clientId,
      algorithms: ["RS256"],
      requiredClaims: ["exp", "sub", "iat"],
    }));
  } catch {
    throw new IdentityError("invalid_token");
  }
  return validateClaims(payload, opts);
}

export function validateClaims(payload: JWTPayload, opts: { allowedDomain: string; nonce?: string }): VerifiedIdentity {
  const domain = opts.allowedDomain.toLowerCase();
  if (opts.nonce !== undefined && payload.nonce !== opts.nonce) throw new IdentityError("nonce_mismatch");
  if (typeof payload.sub !== "string" || !payload.sub) throw new IdentityError("missing_subject");
  if (payload.email_verified !== true) throw new IdentityError("email_not_verified");
  // `hd` is only present for Google Workspace accounts; personal Gmail accounts have none.
  if (typeof payload.hd !== "string" || payload.hd.toLowerCase() !== domain) throw new IdentityError("wrong_domain");
  const email = typeof payload.email === "string" ? payload.email.toLowerCase() : "";
  if (!email.endsWith("@" + domain)) throw new IdentityError("wrong_domain");
  return { sub: payload.sub, email, name: typeof payload.name === "string" ? payload.name : email, hd: payload.hd };
}

export type PortalAccount = { id: string; email: string; status: string; google_sub: string | null };

/**
 * A valid company identity is not enough: there must be an approved, active portal
 * account, and once an account is bound to a Google subject it only ever matches that subject.
 */
export function authorizeAccount(identity: VerifiedIdentity, account: PortalAccount | null): PortalAccount {
  if (!account) throw new IdentityError("no_portal_account");
  if (account.google_sub && account.google_sub !== identity.sub) throw new IdentityError("identity_mismatch");
  if (!account.google_sub && account.email.toLowerCase() !== identity.email) throw new IdentityError("no_portal_account");
  if (account.status !== "active") throw new IdentityError(`account_${account.status}`);
  return account;
}
