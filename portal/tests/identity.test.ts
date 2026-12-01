import { describe, expect, it, beforeAll } from "vitest";
import { SignJWT, generateKeyPair, exportJWK, createLocalJWKSet, type JWTVerifyGetKey } from "jose";
import { authorizeAccount, IdentityError, verifyGoogleIdToken, type VerifiedIdentity } from "../src/lib/auth/identity";

/**
 * Acceptance 2 & 3 — the production identity-validation logic, exercised with locally signed
 * tokens (a stand-in for Google's signing keys). Live Google sign-in itself is NOT VERIFIED here.
 */
const CLIENT_ID = "test-client.apps.googleusercontent.com";
const DOMAIN = "key2nesthomeloans.com";
let keys: JWTVerifyGetKey;
let sign: (claims: Record<string, unknown>, o?: { iss?: string; aud?: string; exp?: string | number; key?: CryptoKey }) => Promise<string>;
let otherKey: CryptoKey;

beforeAll(async () => {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  otherKey = (await generateKeyPair("RS256")).privateKey as CryptoKey;
  keys = createLocalJWKSet({ keys: [{ ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256", use: "sig" }] });
  sign = (claims, o = {}) =>
    new SignJWT(claims).setProtectedHeader({ alg: "RS256", kid: "k1" }).setIssuer(o.iss ?? "https://accounts.google.com")
      .setAudience(o.aud ?? CLIENT_ID).setIssuedAt().setExpirationTime(o.exp ?? "5m").sign(o.key ?? (privateKey as CryptoKey));
});

const good = { sub: "108000000000000000001", email: `person@${DOMAIN}`, email_verified: true, hd: DOMAIN, name: "Person", nonce: "n1" };
const verify = (t: string) => verifyGoogleIdToken(t, { clientId: CLIENT_ID, allowedDomain: DOMAIN, nonce: "n1", keys });
const reason = (p: Promise<unknown>) => p.then(() => "accepted", (e) => (e instanceof IdentityError ? e.reason : `unexpected: ${e}`));

describe("Google identity validation", () => {
  it("accepts a valid company Workspace identity", async () => {
    expect(await verify(await sign(good))).toMatchObject({ sub: good.sub, email: good.email, hd: DOMAIN });
  });
  it("rejects a personal Gmail account (no hosted domain)", async () => {
    const claims: Record<string, unknown> = { ...good };
    delete claims.hd;
    expect(await reason(verify(await sign({ ...claims, email: "someone@gmail.com" })))).toBe("wrong_domain");
  });
  it("rejects an external Workspace domain", async () => {
    expect(await reason(verify(await sign({ ...good, email: "a@other.com", hd: "other.com" })))).toBe("wrong_domain");
  });
  it("rejects an email suffix match without the hosted-domain claim", async () => {
    const claims: Record<string, unknown> = { ...good };
    delete claims.hd;
    expect(await reason(verify(await sign(claims)))).toBe("wrong_domain");
  });
  it("rejects a hosted-domain claim with a non-company email", async () => {
    expect(await reason(verify(await sign({ ...good, email: "a@gmail.com" })))).toBe("wrong_domain");
  });
  it("rejects a look-alike domain", async () => {
    expect(await reason(verify(await sign({ ...good, email: `a@evil-${DOMAIN}`, hd: `evil-${DOMAIN}` })))).toBe("wrong_domain");
  });
  it("rejects an unverified email", async () => {
    expect(await reason(verify(await sign({ ...good, email_verified: false })))).toBe("email_not_verified");
  });
  it("rejects a token for a different audience", async () => {
    expect(await reason(verify(await sign(good, { aud: "another-app" })))).toBe("invalid_token");
  });
  it("rejects a token from a different issuer", async () => {
    expect(await reason(verify(await sign(good, { iss: "https://accounts.example.com" })))).toBe("invalid_token");
  });
  it("rejects an expired token", async () => {
    expect(await reason(verify(await sign(good, { exp: Math.floor(Date.now() / 1000) - 600 })))).toBe("invalid_token");
  });
  it("rejects a token signed with an unknown key", async () => {
    expect(await reason(verify(await sign(good, { key: otherKey })))).toBe("invalid_token");
  });
  it("rejects an unsigned (alg=none) token", async () => {
    const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
    const forged = `${b64({ alg: "none", typ: "JWT" })}.${b64({ ...good, iss: "https://accounts.google.com", aud: CLIENT_ID, exp: Math.floor(Date.now() / 1000) + 300 })}.`;
    expect(await reason(verify(forged))).toBe("invalid_token");
  });
  it("rejects a replayed token with the wrong nonce", async () => {
    expect(await reason(verify(await sign({ ...good, nonce: "other" })))).toBe("nonce_mismatch");
  });
  it("refuses to verify when no client id is configured", async () => {
    expect(await reason(verifyGoogleIdToken(await sign(good), { clientId: "", allowedDomain: DOMAIN, keys }))).toBe("not_configured");
  });
});

describe("Portal account authorization", () => {
  const id: VerifiedIdentity = { sub: "sub-1", email: `person@${DOMAIN}`, name: "P", hd: DOMAIN };
  const why = (fn: () => unknown) => { try { fn(); return "accepted"; } catch (e) { return (e as IdentityError).reason; } };
  it("rejects a valid company identity that has no portal account", () => {
    expect(why(() => authorizeAccount(id, null))).toBe("no_portal_account");
  });
  it("rejects pending, suspended and deactivated accounts", () => {
    for (const status of ["pending", "suspended", "deactivated"]) {
      expect(why(() => authorizeAccount(id, { id: "u", email: id.email, status, google_sub: null }))).toBe(`account_${status}`);
    }
  });
  it("rejects a different Google subject once an account is bound", () => {
    expect(why(() => authorizeAccount(id, { id: "u", email: id.email, status: "active", google_sub: "someone-else" }))).toBe("identity_mismatch");
  });
  it("accepts an approved active account and a bound subject even after an email change", () => {
    expect(why(() => authorizeAccount(id, { id: "u", email: id.email, status: "active", google_sub: null }))).toBe("accepted");
    expect(why(() => authorizeAccount(id, { id: "u", email: `renamed@${DOMAIN}`, status: "active", google_sub: "sub-1" }))).toBe("accepted");
  });
});
