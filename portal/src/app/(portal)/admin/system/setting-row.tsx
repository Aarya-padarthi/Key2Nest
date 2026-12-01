"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiFetch, useToast, type ApiError } from "@/components/ui";

type Setting = { key: string; value: unknown; description: string; version: number };

export function SettingRow({ s, editable }: { s: Setting; editable: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const isList = Array.isArray(s.value), isBool = typeof s.value === "boolean", isNum = typeof s.value === "number";
  const [text, setText] = useState(isList ? (s.value as string[]).join("\n") : String(s.value));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const original = isList ? (s.value as string[]).join("\n") : String(s.value);

  async function save() {
    setBusy(true); setError("");
    const value = isList ? text.split("\n").map((x) => x.trim()).filter(Boolean) : isBool ? text === "true" : isNum ? Number(text) : text;
    try {
      await apiFetch(`/api/admin/settings/${encodeURIComponent(s.key)}`, { method: "PATCH", body: { version: s.version, value } });
      toast(`Setting ${s.key} saved.`);
      router.refresh();
    } catch (e) {
      setError((e as ApiError).fields?.value ?? (e as ApiError).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ padding: "12px 0", borderBottom: "1px solid var(--hairline-soft)" }}>
      <label className="field">
        <span><code>{s.key}</code></span>
        <span className="help">{s.description}</span>
        {isList ? <textarea value={text} disabled={!editable} onChange={(e) => setText(e.target.value)} aria-invalid={error ? true : undefined} />
          : isBool ? <select value={text} disabled={!editable} onChange={(e) => setText(e.target.value)} style={{ maxWidth: 200 }}><option value="true">Yes</option><option value="false">No</option></select>
          : <input value={text} type={isNum ? "number" : "text"} disabled={!editable} onChange={(e) => setText(e.target.value)} style={{ maxWidth: 300 }} aria-invalid={error ? true : undefined} />}
        {isList && <span className="help">One entry per line.</span>}
        {error && <span className="error" role="alert">{error}</span>}
      </label>
      {editable && text !== original && <div className="row" style={{ marginTop: 8 }}><button type="button" className="btn primary sm" disabled={busy} onClick={save}>Save</button><button type="button" className="btn sm" onClick={() => { setText(original); setError(""); }}>Reset</button></div>}
    </div>
  );
}
