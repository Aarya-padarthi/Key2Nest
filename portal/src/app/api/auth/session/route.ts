import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth/session";

export async function GET() {
  const u = await getUser();
  const headers = { "Cache-Control": "no-store" };
  if (!u) return NextResponse.json({ error: { code: "unauthenticated", message: "Sign in is required." } }, { status: 401, headers });
  return NextResponse.json({ data: { id: u.id, name: u.name, email: u.email, role: u.role, roleName: u.roleName, employeeId: u.employeeId, perms: u.perms, csrf: u.csrf } }, { headers });
}
