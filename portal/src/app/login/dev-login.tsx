"use client";

import { useState } from "react";

/** Development-only fixture sign-in form. Rendered only when the server enables it (never in production builds). */
export function DevLogin() {
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const res = await fetch("/api/auth/dev-login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email }) }).catch(() => null);
    // Full reload so the server renders the signed-in shell from scratch.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    if (res?.ok) return window.location.assign("/");
    const json = await res?.json().catch(() => null);
    setError(json?.error?.message ?? "Sign-in failed.");
    setBusy(false);
  }
  return (
    <form className="dev" onSubmit={submit}>
      <label htmlFor="dev-email">Development sign-in (synthetic accounts)</label>
      <input id="dev-email" type="email" required placeholder="name@key2nesthomeloans.com" value={email} onChange={(e) => setEmail(e.target.value)} style={{ marginTop: 6 }} />
      <button className="btn" type="submit" disabled={busy}>Sign in as synthetic user</button>
      {error && <div className="notice err" role="alert">{error}</div>}
      <p className="small" style={{ marginTop: 10 }}>Local development only. The account must still be an approved, active portal user. This form does not exist in production builds.</p>
    </form>
  );
}
