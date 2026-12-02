"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ApiError, apiFetch, Fields, useToast, type FieldDef, type Option } from "./ui";

type Initial = { id: string; version: number; title: string; category: string; tags: string[]; summary: string | null; body: string; audience: string; last_reviewed_on: string | null; next_review_on: string | null };

export function WikiEditor({ categories, initial }: { categories: Option[]; initial?: Initial }) {
  const router = useRouter();
  const toast = useToast();
  const [values, setValues] = useState<Record<string, unknown>>({
    title: initial?.title ?? "", category: initial?.category ?? "", tags: initial?.tags.join(", ") ?? "", summary: initial?.summary ?? "",
    body: initial?.body ?? "", audience: initial?.audience ?? "unclassified", last_reviewed_on: initial?.last_reviewed_on ?? "", next_review_on: initial?.next_review_on ?? "", note: "",
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const fields: FieldDef[] = [
    { name: "title", label: "Title", required: true, wide: true },
    { name: "category", label: "Category", type: "select", options: categories, required: true },
    { name: "tags", label: "Tags", help: "Comma separated" },
    { name: "audience", label: "Audience", type: "select", required: true, help: "Unclassified articles cannot be published.", options: [{ value: "unclassified", label: "Unclassified (not publishable)" }, { value: "general", label: "General — all staff" }, { value: "management", label: "Management only" }] },
    { name: "summary", label: "Summary", wide: true },
    { name: "body", label: "Content", type: "longtext", help: "Markdown: # headings, - lists, **bold**, *italic*, [links](https://…)" },
    { name: "last_reviewed_on", label: "Last reviewed", type: "date" },
    { name: "next_review_on", label: "Next review", type: "date" },
    { name: "note", label: "Change note", wide: true, help: "Recorded in the version history" },
  ];

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setErrors({}); setError("");
    const s = (k: string) => String(values[k] ?? "").trim();
    const payload = {
      title: s("title"), category: s("category"), tags: s("tags") ? s("tags").split(",").map((t) => t.trim()).filter(Boolean) : [], summary: s("summary") || null,
      body: String(values.body ?? ""), audience: s("audience") || "unclassified", last_reviewed_on: s("last_reviewed_on") || null, next_review_on: s("next_review_on") || null, note: s("note") || null,
    };
    try {
      const res = initial
        ? await apiFetch<{ slug: string; status: string }>(`/api/wiki/${initial.id}`, { method: "PATCH", body: { ...payload, version: initial.version } })
        : await apiFetch<{ slug: string }>("/api/wiki", { method: "POST", body: payload });
      toast(initial ? "Article saved as a draft version." : "Draft article created.");
      router.push(`/wiki/${res.slug}`);
      router.refresh();
    } catch (err) {
      const a = err as ApiError;
      setErrors(a.fields ?? {}); setError(a.message); setBusy(false);
    }
  }

  return (
    <form className="card" onSubmit={save}>
      {error && <div className="notice err" role="alert" style={{ marginBottom: 12 }}>{error}</div>}
      <Fields fields={fields} values={values} set={(n, v) => setValues((s) => ({ ...s, [n]: v }))} errors={errors} />
      <div className="row" style={{ marginTop: 16, justifyContent: "flex-end" }}>
        <button type="button" className="btn" onClick={() => router.back()}>Cancel</button>
        <button type="submit" className="btn primary" disabled={busy}>{busy && <span className="spinner" aria-hidden="true" />}Save draft</button>
      </div>
    </form>
  );
}
