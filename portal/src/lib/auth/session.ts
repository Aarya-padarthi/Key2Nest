import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createHash, randomBytes } from "node:crypto";
import { sys } from "../db";
import type { SessionUser } from "../permissions";

export const SESSION_COOKIE = "k2n_session";
const sha = (v: string) => createHash("sha256").update(v).digest("hex");

type Row = {
  session_id: string; csrf_token: string; user_id: string; email: string; display_name: string;
  role: string; role_name: string; full_access: boolean; dashboard: SessionUser["dashboard"]; employee_id: string | null; permissions: string[];
};

/** Resolves the session on every request; account status and permissions always come from the database. */
export async function userFromToken(token: string | undefined): Promise<SessionUser | null> {
  if (!token || token.length > 200) return null;
  const [r] = await sys<Row>("select * from auth_session_user($1)", [sha(token)]);
  if (!r) return null;
  return {
    id: r.user_id, sessionId: r.session_id, csrf: r.csrf_token, email: r.email, name: r.display_name,
    role: r.role, roleName: r.role_name, full: r.full_access, dashboard: r.dashboard, employeeId: r.employee_id, perms: r.permissions,
  };
}

export const getUser = cache(async (): Promise<SessionUser | null> => {
  return userFromToken((await cookies()).get(SESSION_COOKIE)?.value);
});

export async function requirePageUser(): Promise<SessionUser> {
  const user = await getUser();
  if (!user) redirect("/login");
  return user;
}

export async function startSession(userId: string, googleSub: string | null, ip: string | null, userAgent: string | null) {
  const token = randomBytes(32).toString("base64url");
  const csrf = randomBytes(24).toString("base64url");
  await sys("select auth_start_session($1,$2,$3,$4,$5,$6)", [userId, googleSub, sha(token), csrf, ip, userAgent?.slice(0, 300) ?? null]);
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
  });
}

export async function endSession() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) await sys("select auth_end_session($1)", [sha(token)]);
  jar.delete(SESSION_COOKIE);
}
