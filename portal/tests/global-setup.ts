import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";

/**
 * Builds a throw-away test database with the synthetic dataset and starts the PRODUCTION
 * build of the portal against it. K2N_DEV_AUTH=1 is set on purpose: the suite proves the
 * production build ignores it.
 */
if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const swap = (url: string) => { const u = new URL(url); u.pathname = "/k2n_portal_test"; return u.toString(); };
export const TEST_ENV = {
  DATABASE_ADMIN_URL: swap(process.env.DATABASE_ADMIN_URL!),
  DATABASE_URL: swap(process.env.DATABASE_URL!),
  K2N_STORAGE_DIR: ".data/test-documents",
  K2N_SKIP_ENV_FILE: "1",
  K2N_DEV_AUTH: "1",
  K2N_BASE_URL: "http://localhost:3100",
  GOOGLE_CLIENT_ID: "",
  GOOGLE_CLIENT_SECRET: "",
};

let server: ChildProcess | undefined;

export async function startServer(port: number): Promise<ChildProcess> {
  const child = spawn("node_modules/.bin/next", ["start", "-p", String(port)], { env: { ...process.env, ...TEST_ENV, NODE_ENV: "production" }, stdio: "pipe" });
  let log = "";
  const keep = (d: Buffer) => { log += d; appendFileSync(".data/test-server.log", d); };
  child.stdout?.on("data", keep);
  child.stderr?.on("data", keep);
  for (let i = 0; i < 80; i++) {
    await new Promise((r) => setTimeout(r, 250));
    if (child.exitCode !== null) throw new Error(`next start exited early:\n${log}`);
    const ok = await fetch(`http://localhost:${port}/login`).then((r) => r.ok).catch(() => false);
    if (ok) return child;
  }
  child.kill();
  throw new Error(`Server on port ${port} did not start:\n${log}`);
}

export default async function setup() {
  if (!existsSync(".next/BUILD_ID")) throw new Error("No production build found. Run `npm run build` first (npm test does this for you).");
  rmSync(TEST_ENV.K2N_STORAGE_DIR, { recursive: true, force: true });
  mkdirSync(".data", { recursive: true });
  writeFileSync(".data/test-server.log", "");
  const env = { ...process.env, ...TEST_ENV };
  if (process.env.K2N_TEST_FROM_BASELINE === "1") {
    // Upgrade rehearsal: schema and synthetic data exactly as at the development baseline, then later migrations on top.
    execFileSync("node", ["scripts/migrate.mjs", "--reset", "--through=003_reference_data.sql"], { env, stdio: "pipe" });
    execFileSync("node", ["tests/fixtures/baseline-seed.mjs"], { env, stdio: "pipe" });
    execFileSync("node", ["scripts/migrate.mjs"], { env, stdio: "pipe" });
  } else {
    execFileSync("node", ["scripts/migrate.mjs", "--reset"], { env, stdio: "pipe" });
    execFileSync("node", ["scripts/seed.mjs"], { env, stdio: "pipe" });
  }
  server = await startServer(3100);
  Object.assign(process.env, TEST_ENV);
  return async () => {
    server?.kill();
  };
}
