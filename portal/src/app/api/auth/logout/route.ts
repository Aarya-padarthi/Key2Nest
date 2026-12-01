import { NextResponse, type NextRequest } from "next/server";
import { endSession, getUser } from "@/lib/auth/session";
import { sameOrigin } from "@/lib/http";
import { tx } from "@/lib/db";
import { audit } from "@/lib/audit";

export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return NextResponse.json({ error: { code: "forbidden", message: "Cross-origin request rejected." } }, { status: 403 });
  const user = await getUser();
  if (user) await tx(user.id, (db) => audit(db, user, "auth.logout", "session", user.sessionId, "Signed out")).catch(() => {});
  await endSession();
  return NextResponse.json({ data: { ok: true } }, { headers: { "Cache-Control": "no-store" } });
}
