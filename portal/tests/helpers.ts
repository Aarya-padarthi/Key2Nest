import pg from "pg";
import { createHash, randomBytes } from "node:crypto";

export const BASE = "http://localhost:3100";
const DOMAIN = "key2nesthomeloans.com";
export const mail = (key: string) => `synthetic.${key}@${DOMAIN}`;

/** Owner connection: used only to arrange and inspect test state, never to exercise the app. */
export const admin = new pg.Pool({ connectionString: process.env.DATABASE_ADMIN_URL, max: 3 });
/** The application's own least-privilege connection, to test the database policies directly. */
export const appDb = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 3 });

export async function row<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T> {
  return (await admin.query(sql, params)).rows[0] as T;
}
export async function userId(key: string): Promise<string> {
  return (await row<{ id: string }>("select id from portal_users where email = $1", [mail(key)])).id;
}
export async function empId(key: string): Promise<string> {
  return (await row<{ id: string }>("select id from employees where work_email = $1", [mail(key)])).id;
}

export type Client = {
  token: string; csrf: string; userId: string;
  raw: (path: string, init?: RequestInit & { noCsrf?: boolean; origin?: string }) => Promise<Response>;
  get: <T = any>(path: string) => Promise<{ status: number; data: T; error?: { code: string; message: string; fields?: Record<string, string> } }>;
  send: <T = any>(method: string, path: string, body?: unknown) => Promise<{ status: number; data: T; error?: { code: string; message: string; fields?: Record<string, string> } }>;
  upload: (path: string, fields: Record<string, string | Blob>, fileName?: string) => Promise<{ status: number; data: any; error?: { code: string; message: string } }>;
};

/** Opens a real server-side session for a seeded user (the same rows a Google sign-in would create). */
export async function login(key: string): Promise<Client> {
  return loginAs(await userId(key));
}
/** Session for any account by id (used for accounts the tests create themselves). */
export async function loginAs(uid: string): Promise<Client> {
  const token = randomBytes(32).toString("base64url");
  const csrf = randomBytes(24).toString("base64url");
  await admin.query("insert into sessions (token_hash, user_id, csrf_token, expires_at) values ($1,$2,$3, now() + interval '2 hours')",
    [createHash("sha256").update(token).digest("hex"), uid, csrf]);
  return client(token, csrf, uid);
}

export function client(token: string, csrf: string, uid = ""): Client {
  const raw: Client["raw"] = (path, init = {}) => {
    const { noCsrf, origin, ...rest } = init;
    const headers = new Headers(rest.headers);
    if (token) headers.set("cookie", `k2n_session=${token}`);
    if (rest.method && rest.method !== "GET") {
      headers.set("origin", origin ?? BASE);
      if (!noCsrf) headers.set("x-csrf-token", csrf);
    }
    return fetch(BASE + path, { ...rest, headers, redirect: "manual" });
  };
  const parse = async (res: Response) => {
    const json = await res.json().catch(() => ({}));
    return { status: res.status, data: json.data, error: json.error };
  };
  return {
    token, csrf, userId: uid, raw,
    get: async (path) => parse(await raw(path)),
    send: async (method, path, body) => parse(await raw(path, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { "content-type": "application/json" } })),
    upload: async (path, fields, fileName = "file.txt") => {
      const form = new FormData();
      for (const [k, v] of Object.entries(fields)) {
        if (typeof v === "string") form.append(k, v);
        else form.append(k, v, fileName);
      }
      return parse(await raw(path, { method: "POST", body: form }));
    },
  };
}
export const anon = client("", "");

/** Runs SQL as the application role under a given portal user — exactly what a request handler does. */
export async function asUser<T>(uid: string | null, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await appDb.connect();
  try {
    await c.query("begin");
    await c.query("select set_config('app.user_id', $1, true)", [uid ?? ""]);
    return await fn(c);
  } finally {
    await c.query("rollback").catch(() => {});
    c.release();
  }
}

let n = 0;
export const unique = () => `${Date.now().toString(36)}${(n++).toString(36)}`;
export function newEmployee(over: Record<string, unknown> = {}) {
  const u = unique();
  return {
    first_name: "Test", last_name: `Person-${u}`, work_email: `test.${u}@${DOMAIN}`, designation: "Mortgage Loan Originator",
    department: "Sales", record_group: "loan_officer", employment_status: "pending_start", joining_date: "2027-01-15", ...over,
  };
}

/** Creates a synthetic Loan Officer employee with an active portal account, through the real admin APIs. */
export async function makeLoanOfficer(adminClient: Client, over: Record<string, unknown> = {}) {
  const input = newEmployee(over);
  const e = await adminClient.send("POST", "/api/employees", input);
  if (e.status !== 200) throw new Error(`employee create failed: ${JSON.stringify(e.error)}`);
  const u = await adminClient.send("POST", "/api/access/users", { employee_id: e.data.id, role: "loan_officer", status: "active" });
  if (u.status !== 200) throw new Error(`account create failed: ${JSON.stringify(u.error)}`);
  return { employeeId: e.data.id as string, code: e.data.employee_code as string, userId: u.data.id as string, input, client: await loginAs(u.data.id) };
}
