// Applies SQL migrations in order. `--reset` rebuilds a LOCAL database from scratch.
import { need } from "./env.mjs";
import pg from "pg";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const adminUrl = need("DATABASE_ADMIN_URL");
const appUrl = new URL(need("DATABASE_URL"));
const reset = process.argv.includes("--reset");
// `--through=<file>` stops after that migration (used to rehearse upgrades from an earlier state).
const through = process.argv.find((a) => a.startsWith("--through="))?.split("=")[1];
const client = new pg.Client({ connectionString: adminUrl });
await client.connect();
try {
  if (reset) {
    const host = new URL(adminUrl).hostname;
    if (!["localhost", "127.0.0.1", "::1"].includes(host) || process.env.NODE_ENV === "production") {
      throw new Error("Refusing to reset: --reset is only permitted against a local development database.");
    }
    await client.query("drop schema public cascade; create schema public;");
  }
  // Least-privilege application role (never the table owner, so row-level security applies).
  if (decodeURIComponent(appUrl.username) !== "k2n_app") throw new Error("DATABASE_URL must connect as the k2n_app role");
  const exists = await client.query("select 1 from pg_roles where rolname = 'k2n_app'");
  const pw = client.escapeLiteral(decodeURIComponent(appUrl.password));
  await client.query(`${exists.rowCount ? "alter" : "create"} role k2n_app login password ${pw} nosuperuser nobypassrls`);
  await client.query("grant usage on schema public to k2n_app");
  await client.query("create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())");
  const done = new Set((await client.query("select name from schema_migrations")).rows.map((r) => r.name));
  const dir = join(import.meta.dirname, "..", "db", "migrations");
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    if (through && file > through) break;
    if (done.has(file)) continue;
    await client.query("begin");
    try {
      await client.query(readFileSync(join(dir, file), "utf8"));
      await client.query("insert into schema_migrations (name) values ($1)", [file]);
      await client.query("commit");
      console.log(`applied ${file}`);
    } catch (e) {
      await client.query("rollback");
      throw new Error(`Migration ${file} failed: ${e.message}`);
    }
  }
  console.log("migrations up to date");
} finally {
  await client.end();
}
