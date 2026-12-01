import { NextResponse, type NextRequest } from "next/server";
import { googleConfig, completeLogin, recordDenied } from "@/lib/auth/login";
import { IdentityError, verifyGoogleIdToken } from "@/lib/auth/identity";

export async function GET(req: NextRequest) {
  const fail = (reason: string) => {
    const res = NextResponse.redirect(new URL(`/login?error=${encodeURIComponent(reason)}`, req.url));
    res.cookies.delete({ name: "k2n_oauth", path: "/api/auth/google" });
    return res;
  };
  const cfg = googleConfig();
  if (!cfg) return fail("not_configured");
  try {
    const saved = JSON.parse(req.cookies.get("k2n_oauth")?.value ?? "null") as { state: string; nonce: string; verifier: string } | null;
    const q = req.nextUrl.searchParams;
    if (!saved || !q.get("code") || q.get("state") !== saved.state) return fail("invalid_request");
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code: q.get("code")!, client_id: cfg.clientId, client_secret: cfg.clientSecret, redirect_uri: cfg.redirectUri,
        grant_type: "authorization_code", code_verifier: saved.verifier,
      }),
    });
    if (!tokenRes.ok) return fail("token_exchange_failed");
    const { id_token } = (await tokenRes.json()) as { id_token?: string };
    if (!id_token) return fail("token_exchange_failed");
    const identity = await verifyGoogleIdToken(id_token, { clientId: cfg.clientId, allowedDomain: cfg.allowedDomain, nonce: saved.nonce });
    await completeLogin(identity, req, { bindSubject: true });
    const res = NextResponse.redirect(new URL("/", req.url));
    res.cookies.delete({ name: "k2n_oauth", path: "/api/auth/google" });
    return res;
  } catch (e) {
    if (e instanceof IdentityError) {
      await recordDenied(e.reason, req);
      // The visitor learns only that access was denied, not which check failed.
      return fail("access_denied");
    }
    console.error("[k2n] sign-in failure", e);
    return fail("sign_in_failed");
  }
}
