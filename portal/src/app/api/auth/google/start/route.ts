import { NextResponse, type NextRequest } from "next/server";
import { randomBytes, createHash } from "node:crypto";
import { googleConfig } from "@/lib/auth/login";
import { clientIp, rateLimited } from "@/lib/http";

/** Begins the Google OpenID Connect authorization-code flow (with state, nonce and PKCE). */
export async function GET(req: NextRequest) {
  const cfg = googleConfig();
  if (!cfg) return NextResponse.redirect(new URL("/login?error=not_configured", req.url));
  if (await rateLimited(`login:${clientIp(req) ?? "local"}`, 30, 60)) return NextResponse.redirect(new URL("/login?error=rate_limited", req.url));
  const state = randomBytes(24).toString("base64url");
  const nonce = randomBytes(24).toString("base64url");
  const verifier = randomBytes(48).toString("base64url");
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: cfg.clientId, redirect_uri: cfg.redirectUri, response_type: "code", scope: "openid email profile",
    state, nonce, hd: cfg.allowedDomain, prompt: "select_account",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256",
  }).toString();
  const res = NextResponse.redirect(url);
  res.cookies.set("k2n_oauth", JSON.stringify({ state, nonce, verifier }), {
    httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/api/auth/google", maxAge: 600,
  });
  return res;
}
