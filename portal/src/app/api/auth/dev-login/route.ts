import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { devAuthEnabled, completeLogin } from "@/lib/auth/login";
import { clientIp, errorResponse, rateLimited, sameOrigin } from "@/lib/http";
import { AppError } from "@/lib/errors";

/**
 * DEVELOPMENT-ONLY synthetic sign-in. It replaces only the Google identity step: the account
 * must still be an approved, active portal user. In a production build `devAuthEnabled()` is
 * constant-false and this route answers 404.
 */
export async function POST(req: NextRequest) {
  if (!devAuthEnabled()) return new NextResponse(null, { status: 404 });
  try {
    if (!sameOrigin(req)) throw new AppError(403, "forbidden", "Cross-origin request rejected.");
    if (await rateLimited(`login:${clientIp(req) ?? "local"}`, 30, 60)) throw new AppError(429, "rate_limited", "Too many sign-in attempts. Please wait a minute.");
    const { email } = z.object({ email: z.email() }).parse(await req.json());
    await completeLogin({ sub: `dev-fixture:${email.toLowerCase()}`, email: email.toLowerCase(), name: email, hd: "dev-fixture" }, req, { bindSubject: false });
    return NextResponse.json({ data: { ok: true } }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return errorResponse(e);
  }
}
