import { existsSync } from "node:fs";
// Loads .env.local for CLI scripts (Next.js loads it on its own).
if (existsSync(".env.local") && !process.env.K2N_SKIP_ENV_FILE) process.loadEnvFile(".env.local");
export function need(name) {
  const v = process.env[name];
  if (!v) { console.error(`Missing environment variable ${name}. See .env.example.`); process.exit(1); }
  return v;
}
