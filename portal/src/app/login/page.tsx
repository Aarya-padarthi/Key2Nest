import Image from "next/image";
import { redirect } from "next/navigation";
import { getUser } from "@/lib/auth/session";
import { devAuthEnabled, googleConfig } from "@/lib/auth/login";
import { DevLogin } from "./dev-login";

export const dynamic = "force-dynamic";
export const metadata = { title: "Sign in" };

const MESSAGES: Record<string, string> = {
  access_denied: "Access denied. Only approved, active Key2Nest portal accounts can sign in.",
  not_configured: "Google Workspace sign-in has not been configured for this environment.",
  session_expired: "Your session has ended. Please sign in again.",
  rate_limited: "Too many sign-in attempts. Please wait a minute and try again.",
  invalid_request: "The sign-in request could not be validated. Please try again.",
  token_exchange_failed: "Google sign-in could not be completed. Please try again.",
  sign_in_failed: "Sign-in failed. Please try again.",
};

/** The only page visible without a session. It shows no company data of any kind. */
export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  if (await getUser()) redirect("/");
  const { error } = await searchParams;
  const google = googleConfig() !== null;
  return (
    <main className="login">
      <div className="login-card">
        <Image src="/brand/Logo_DV-1x.png" alt="Key2Nest Home Loans" width={190} height={190} priority />
        <h1>Internal Portal</h1>
        <p>For authorised Key2Nest Home Loans personnel only.</p>
        {error && <div className="notice err" role="alert">{MESSAGES[error] ?? MESSAGES.sign_in_failed}</div>}
        {google ? (
          <a className="btn primary" href="/api/auth/google/start">Sign in with Google Workspace</a>
        ) : (
          <button className="btn primary" type="button" disabled title="Not configured">Sign in with Google Workspace</button>
        )}
        {!google && <p className="small" style={{ marginTop: 10 }}>Google Workspace sign-in is not configured in this environment.</p>}
        {devAuthEnabled() && <DevLogin />}
      </div>
    </main>
  );
}
