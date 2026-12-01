"use client";

export default function PortalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="card empty" role="alert">
      <b>This page could not be loaded</b>
      The portal could not retrieve the information. No changes were made.
      {error.digest && <div className="small muted">Reference: {error.digest}</div>}
      <div style={{ marginTop: 14 }}><button type="button" className="btn primary" onClick={reset}>Try again</button></div>
    </div>
  );
}
