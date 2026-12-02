import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { anon, login, BASE } from "./helpers";

const walk = (dir: string): string[] => readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? walk(p) : [p]; });

describe("AC20 — the production build has no synthetic authentication bypass", () => {
  it("answers 404 on the development sign-in route even with K2N_DEV_AUTH=1 in the environment", async () => {
    expect(process.env.K2N_DEV_AUTH).toBe("1");
    const res = await fetch(BASE + "/api/auth/dev-login", { method: "POST", headers: { "content-type": "application/json", origin: BASE }, body: JSON.stringify({ email: "synthetic.superadmin@key2nesthomeloans.com" }) });
    expect(res.status).toBe(404);
    expect(res.headers.get("set-cookie")).toBeNull();
  });
  it("does not render the development sign-in form", async () => {
    const html = await (await fetch(BASE + "/login")).text();
    expect(html).not.toContain("Development sign-in");
    expect(html).not.toContain("dev-email");
  });
  it("does not start Google sign-in when it is not configured", async () => {
    const res = await anon.raw("/api/auth/google/start");
    expect(res.headers.get("location")).toContain("/login?error=not_configured");
    expect((await anon.raw("/api/auth/google/callback?code=x&state=y")).headers.get("location")).toContain("/login?error=");
  });
});

describe("AC21 — no credentials or confidential data in source or client payloads", () => {
  const dbPassword = decodeURIComponent(new URL(process.env.DATABASE_URL!).password);
  it("ships no secrets or server configuration in browser bundles", () => {
    const files = walk(".next/static").filter((f) => /\.(js|css|map)$/.test(f));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      const src = readFileSync(f, "utf8");
      for (const needle of ["DATABASE_URL", "DATABASE_ADMIN_URL", "GOOGLE_CLIENT_SECRET", "postgres://", dbPassword, "auth_session_user", "role_permissions"]) {
        expect(src.includes(needle), `${f} contains ${needle}`).toBe(false);
      }
    }
  });
  it("has no hardcoded credentials in the source tree", () => {
    const files = [...walk("src"), ...walk("scripts"), ...walk("db")].filter((f) => /\.(ts|tsx|mjs|sql)$/.test(f));
    for (const f of files) {
      const src = readFileSync(f, "utf8");
      expect(/postgres(ql)?:\/\/[^\s"'`]+:[^\s"'`@]+@/.test(src), `${f} has a connection string`).toBe(false);
      expect(/(password|secret|api[_-]?key)\s*[:=]\s*["'][^"']{6,}["']/i.test(src), `${f} has a literal secret`).toBe(false);
      expect(src.includes(dbPassword), `${f} contains the database password`).toBe(false);
    }
  });
  it("uses an HttpOnly session and never returns identity internals to the browser", async () => {
    const c = await login("mlo2");
    const me = (await c.get("/api/auth/session")).data;
    expect(Object.keys(me).sort()).toEqual(["csrf", "email", "employeeId", "id", "name", "perms", "role", "roleName"]);
    const page = await (await c.raw("/")).text();
    for (const leak of ["google_sub", "token_hash", c.token, "example.invalid"]) expect(page).not.toContain(leak);
    const users = JSON.stringify((await (await login("opsadmin")).get("/api/access/users")).data);
    expect(users).not.toContain("google_sub");
  });
  it("sends security headers and never caches API responses", async () => {
    const res = await fetch(BASE + "/login");
    expect(res.headers.get("content-security-policy")).toContain("frame-ancestors 'self'");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("strict-transport-security")).toContain("max-age");
    expect(res.headers.get("x-powered-by")).toBeNull();
    expect((await anon.raw("/api/employees")).headers.get("cache-control")).toBe("no-store");
  });
  it("returns generic errors without internals", async () => {
    const c = await login("hradmin");
    const res = await c.send("PATCH", "/api/employees/not-a-uuid", { version: 1, designation: "x" });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(JSON.stringify(res.error)).not.toMatch(/select|insert|pg_|stack|\.ts/i);
  });
});
