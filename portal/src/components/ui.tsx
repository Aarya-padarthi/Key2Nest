"use client";

import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { fmt } from "@/lib/format";

/* ───────── API client ───────── */
export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public fields?: Record<string, string>) {
    super(message);
  }
}

function csrf(): string {
  return document.querySelector<HTMLMetaElement>('meta[name="k2n-csrf"]')?.content ?? "";
}

/** A request only counts as successful when the server confirms it; every other outcome throws. */
export async function apiFetch<T = unknown>(url: string, opts: { method?: string; body?: unknown; form?: FormData } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: opts.method ?? "GET",
      headers: { "x-csrf-token": csrf(), ...(opts.body !== undefined ? { "Content-Type": "application/json" } : {}) },
      body: opts.form ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined),
      credentials: "same-origin",
    });
  } catch {
    throw new ApiError(0, "network", "The server could not be reached. Nothing was saved.");
  }
  const json = (await res.json().catch(() => null)) as { data?: T; error?: { code: string; message: string; fields?: Record<string, string> } } | null;
  if (res.status === 401) {
    // A full reload is intended here: it discards all in-memory state from the ended session.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign("/login?error=session_expired");
    throw new ApiError(401, "unauthenticated", "Your session has ended. Please sign in again.");
  }
  if (!res.ok || !json) {
    throw new ApiError(res.status, json?.error?.code ?? "error", json?.error?.message ?? `The request failed (${res.status}). Nothing was saved.`, json?.error?.fields);
  }
  return json.data as T;
}

/* ───────── Toasts ───────── */
type Toast = { id: number; text: string; kind: "ok" | "err" };
const ToastCtx = createContext<(text: string, kind?: "ok" | "err") => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((text: string, kind: "ok" | "err" = "ok") => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, text, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === "err" ? 9000 : 4500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind === "err" ? "err" : ""}`} role={t.kind === "err" ? "alert" : undefined}>{t.text}</div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

/* ───────── Modal ───────── */
export function Modal({ title, onClose, children, footer, small }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; small?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>("input:not([type=hidden]), select, textarea, button")?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      prev?.focus();
    };
  }, [onClose]);
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${small ? "sm" : ""}`} role="dialog" aria-modal="true" aria-labelledby={titleId} ref={ref}>
        <div className="modal-head"><h2 id={titleId}>{title}</h2></div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

/* ───────── Forms ───────── */
export type Option = { value: string; label: string };
export type FieldDef = {
  name: string;
  label: string;
  type?: "text" | "email" | "textarea" | "select" | "date" | "datetime" | "number" | "money" | "checkbox" | "tags" | "multi" | "file" | "longtext";
  options?: Option[];
  required?: boolean;
  help?: string;
  placeholder?: string;
  wide?: boolean;
  /** Omit this field from the payload when editing (identity fields). */
  createOnly?: boolean;
  /** Show (and send) this field only while another field has one of these values. */
  showIf?: { field: string; in: string[] };
};

type Values = Record<string, unknown>;

function toInput(f: FieldDef, v: unknown): unknown {
  if (f.type === "checkbox") return Boolean(v);
  if (f.type === "multi") return Array.isArray(v) ? v : [];
  if (f.type === "tags") return Array.isArray(v) ? v.join(", ") : "";
  if (f.type === "money") return typeof v === "number" ? (v / 100).toFixed(2) : "";
  if (f.type === "datetime") return v ? toLocalInput(new Date(v as string)) : "";
  if (f.type === "date") return v ? String(v).slice(0, 10) : "";
  return v == null ? "" : String(v);
}
function toLocalInput(d: Date) {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
function toPayload(f: FieldDef, v: unknown): unknown {
  if (f.type === "checkbox" || f.type === "multi") return v;
  const s = String(v ?? "").trim();
  if (f.type === "tags") return s ? s.split(",").map((x) => x.trim()).filter(Boolean) : [];
  if (f.type === "number") return s === "" ? null : Number(s);
  if (f.type === "money") return s === "" ? null : Math.round(Number(s) * 100);
  if (f.type === "datetime") return s ? new Date(s).toISOString() : null;
  return s === "" ? null : s;
}

export function Fields({ fields, values, set, errors }: { fields: FieldDef[]; values: Values; set: (name: string, v: unknown) => void; errors: Record<string, string> }) {
  return (
    <div className="form-grid">
      {fields.filter((f) => !f.showIf || f.showIf.in.includes(String(values[f.showIf.field] ?? ""))).map((f) => {
        const err = errors[f.name];
        const common = { id: `f-${f.name}`, name: f.name, "aria-invalid": err ? true : undefined, "aria-describedby": err ? `e-${f.name}` : undefined, required: f.required };
        const v = values[f.name];
        let control: ReactNode;
        if (f.type === "checkbox") {
          return (
            <label key={f.name} className={`check ${f.wide ? "wide" : ""}`}>
              <input type="checkbox" checked={Boolean(v)} onChange={(e) => set(f.name, e.target.checked)} name={f.name} /> {f.label}
              {f.help && <span className="muted small">— {f.help}</span>}
            </label>
          );
        } else if (f.type === "multi") {
          const arr = (v as string[]) ?? [];
          control = (
            <span className="checks" role="group" aria-label={f.label}>
              {f.options?.map((o) => (
                <label key={o.value} className="check">
                  <input type="checkbox" checked={arr.includes(o.value)} onChange={(e) => set(f.name, e.target.checked ? [...arr, o.value] : arr.filter((x) => x !== o.value))} /> {o.label}
                </label>
              ))}
            </span>
          );
        } else if (f.type === "select") {
          control = (
            <select {...common} value={String(v ?? "")} onChange={(e) => set(f.name, e.target.value)}>
              {!f.required && <option value="">—</option>}
              {f.required && !v && <option value="" disabled>Select…</option>}
              {f.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          );
        } else if (f.type === "textarea" || f.type === "longtext") {
          control = <textarea {...common} value={String(v ?? "")} placeholder={f.placeholder} style={f.type === "longtext" ? { minHeight: 280, fontFamily: "ui-monospace, monospace", fontSize: 13.5 } : undefined} onChange={(e) => set(f.name, e.target.value)} />;
        } else if (f.type === "file") {
          control = <input {...common} type="file" onChange={(e) => set(f.name, e.target.files?.[0] ?? null)} />;
        } else {
          const type = { date: "date", datetime: "datetime-local", number: "number", money: "number", email: "email" }[f.type as string] ?? "text";
          control = <input {...common} type={type} step={f.type === "money" ? "0.01" : undefined} min={f.type === "money" ? 0 : undefined} value={String(v ?? "")} placeholder={f.placeholder} onChange={(e) => set(f.name, e.target.value)} />;
        }
        const wide = f.wide || f.type === "textarea" || f.type === "longtext" || f.type === "multi";
        return (
          <label key={f.name} className={`field ${wide ? "wide" : ""}`} htmlFor={f.type === "multi" ? undefined : `f-${f.name}`}>
            <span>{f.label}{f.required && <span aria-hidden="true"> *</span>}</span>
            {control}
            {f.help && <span className="help">{f.help}</span>}
            {err && <span className="error" id={`e-${f.name}`} role="alert">{err}</span>}
          </label>
        );
      })}
    </div>
  );
}

export type FormSpec = {
  title: string;
  fields: FieldDef[];
  url: string;
  method?: "POST" | "PATCH";
  /** Sent with the payload unchanged (e.g. foreign keys, version). */
  extra?: Values;
  submitLabel?: string;
  success?: string;
  /** Send as multipart form data (file uploads). */
  multipart?: boolean;
  intro?: string;
  redirect?: string; // may contain {id} / {slug} from the response
};

export function FormModal({ spec, initial, onClose }: { spec: FormSpec; initial?: Values; onClose: (saved: boolean) => void }) {
  const router = useRouter();
  const toast = useToast();
  const editing = spec.method === "PATCH";
  const fields = useMemo(() => spec.fields.filter((f) => !(editing && f.createOnly)), [spec.fields, editing]);
  const [values, setValues] = useState<Values>(() => Object.fromEntries(fields.map((f) => [f.name, toInput(f, initial?.[f.name])])));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState(false);
  const close = useCallback(() => onClose(false), [onClose]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return; // guards against double submission
    setBusy(true);
    setErrors({});
    setFormError("");
    try {
      let data: Record<string, unknown> | null;
      if (spec.multipart) {
        const form = new FormData();
        for (const f of fields) {
          const v = values[f.name];
          if (f.type === "file") { if (v) form.append(f.name, v as File); } else form.append(f.name, String(v ?? ""));
        }
        for (const [k, v] of Object.entries(spec.extra ?? {})) form.append(k, String(v));
        data = await apiFetch(spec.url, { method: "POST", form });
      } else {
        const payload: Values = { ...(spec.extra ?? {}) };
        for (const f of fields) if (!f.showIf || f.showIf.in.includes(String(values[f.showIf.field] ?? ""))) payload[f.name] = toPayload(f, values[f.name]);
        data = await apiFetch(spec.url, { method: spec.method ?? "POST", body: payload });
      }
      toast(spec.success ?? "Saved.");
      onClose(true);
      if (spec.redirect && data) router.push(spec.redirect.replace(/\{(\w+)\}/g, (_, k) => String(data![k] ?? "")));
      router.refresh();
    } catch (err) {
      const e2 = err as ApiError;
      setErrors(e2.fields ?? {});
      setFormError(e2.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={spec.title} onClose={close}>
      <form onSubmit={submit} noValidate={false}>
        {spec.intro && <p className="muted small">{spec.intro}</p>}
        {formError && <div className="notice err" role="alert" style={{ marginBottom: 12 }}>{formError}</div>}
        <Fields fields={fields} values={values} set={(n, v) => setValues((s) => ({ ...s, [n]: v }))} errors={errors} />
        <div className="modal-foot" style={{ margin: "16px -22px -16px" }}>
          <button type="button" className="btn" onClick={close}>Cancel</button>
          <button type="submit" className="btn primary" disabled={busy}>{busy && <span className="spinner" aria-hidden="true" />}{spec.submitLabel ?? "Save"}</button>
        </div>
      </form>
    </Modal>
  );
}

export function FormButton({ label, spec, initial, variant = "", small, defaultOpen }: { label: string; spec: FormSpec; initial?: Values; variant?: string; small?: boolean; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(Boolean(defaultOpen));
  return (
    <>
      <button type="button" className={`btn ${variant} ${small ? "sm" : ""}`} onClick={() => setOpen(true)}>{label}</button>
      {open && <FormModal spec={spec} initial={initial} onClose={() => setOpen(false)} />}
    </>
  );
}

/* ───────── Action button (confirm + optional note) ───────── */
export type ActionSpec = {
  label: string;
  url: string;
  method?: "POST" | "PATCH" | "DELETE";
  body?: Values;
  confirm?: string;
  prompt?: { name: string; label: string; required?: boolean };
  success?: string;
  variant?: string;
  redirect?: string;
};

export function ActionButton({ spec, small }: { spec: ActionSpec; small?: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const needsDialog = Boolean(spec.confirm || spec.prompt);

  async function run() {
    if (busy) return;
    if (spec.prompt?.required && !note.trim()) return setError("This is required.");
    setBusy(true);
    setError("");
    try {
      const body = spec.prompt ? { ...(spec.body ?? {}), [spec.prompt.name]: note.trim() || null } : spec.body;
      const res = await apiFetch<Record<string, unknown> | null>(spec.url, { method: spec.method ?? "POST", body: body ?? (spec.method === "DELETE" ? undefined : {}) });
      const warn = res && typeof res === "object" && res.notification === "failed";
      toast(warn ? `${spec.success ?? "Done."} Notification delivery FAILED: ${res.notification_error ?? "unknown error"}.` : spec.success ?? "Done.", warn ? "err" : "ok");
      setOpen(false);
      if (spec.redirect) router.push(spec.redirect);
      router.refresh();
    } catch (e) {
      const msg = (e as ApiError).message;
      if (needsDialog) setError(msg);
      else toast(msg, "err");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" className={`btn ${spec.variant ?? ""} ${small ? "sm" : ""}`} disabled={busy} onClick={() => (needsDialog ? setOpen(true) : run())}>
        {busy && !needsDialog && <span className="spinner" aria-hidden="true" />}{spec.label}
      </button>
      {open && (
        <Modal small title={spec.label} onClose={() => setOpen(false)}
          footer={<>
            <button type="button" className="btn" onClick={() => setOpen(false)}>Cancel</button>
            <button type="button" className={`btn ${spec.variant === "danger" ? "danger" : "primary"}`} disabled={busy} onClick={run}>{busy && <span className="spinner" aria-hidden="true" />}Confirm</button>
          </>}>
          {spec.confirm && <p>{spec.confirm}</p>}
          {spec.prompt && (
            <label className="field">
              <span>{spec.prompt.label}{spec.prompt.required && " *"}</span>
              <textarea value={note} onChange={(e) => setNote(e.target.value)} />
            </label>
          )}
          {error && <div className="notice err" role="alert" style={{ marginTop: 10 }}>{error}</div>}
        </Modal>
      )}
    </>
  );
}

/* ───────── Data table ───────── */
export type Column = {
  key: string;
  label: string;
  type?: "text" | "date" | "datetime" | "badge" | "money" | "bool" | "list" | "progress";
  href?: string; // e.g. /employees/{id}
  hideSm?: boolean;
  /** For progress: key holding the total. */
  totalKey?: string;
};
export type RowAction = Omit<ActionSpec, "url"> & { url: string; showIf?: { key: string; in: string[] }; withVersion?: boolean };
type Row = Record<string, unknown>;

const TONES: Record<string, string> = {
  active: "ok", completed: "ok", done: "ok", published: "ok", granted: "ok", approved: "ok", paid: "ok", funded: "ok", reconciled: "ok", success: "ok", resolved: "ok", enrolled: "ok", captured: "ok", remediated: "ok", confirmed: "ok", connected: "ok",
  pending: "warn", pending_start: "warn", in_review: "warn", required: "warn", requested: "warn", scheduled: "info", in_progress: "info", ready: "gold", offboarding: "warn", on_hold: "warn", high: "err", urgent: "err", partial: "warn", pending_configuration: "warn", not_verified: "warn", medium: "warn", test_adapter: "info", queued: "info", qualified: "info", contacted: "info", on_leave: "info",
  expired: "err", exception: "err", blocked: "err", failed: "err", suspended: "err", deactivated: "err", error: "err", lost: "err", open: "warn", not_enrolled: "err", closed_lost: "err",
};
export function Badge({ value }: { value: unknown }) {
  if (value == null || value === "") return <span className="muted">—</span>;
  const s = String(value);
  return <span className={`badge ${TONES[s] ?? ""}`}>{s.replace(/_/g, " ")}</span>;
}

const fill = (tpl: string, row: Row) => tpl.replace(/\{(\w+)\}/g, (_, k) => encodeURIComponent(String(row[k] ?? "")));

export function DataTable({
  columns, rows, searchKeys, filters, edit, actions, empty, exportHref, toolbar, compact,
}: {
  columns: Column[];
  rows: Row[];
  searchKeys?: string[];
  filters?: { key: string; label: string; options?: Option[] }[];
  edit?: { spec: Omit<FormSpec, "url" | "method">; url: string; label?: string; showIf?: string };
  actions?: RowAction[];
  empty?: string;
  exportHref?: string;
  toolbar?: ReactNode;
  /** Short lists inside a profile: no search bar or counters. */
  compact?: boolean;
}) {
  const [term, setTerm] = useState("");
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(null);
  const [active, setActive] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState<Row | null>(null);

  const view = useMemo(() => {
    const t = term.trim().toLowerCase();
    let out = rows.filter((r) => {
      for (const [k, v] of Object.entries(active)) if (v && String(r[k] ?? "") !== v) return false;
      if (!t) return true;
      return (searchKeys ?? columns.map((c) => c.key)).some((k) => String(r[k] ?? "").toLowerCase().includes(t));
    });
    if (sort) {
      out = [...out].sort((a, b) => {
        const x = a[sort.key], y = b[sort.key];
        if (x == null || x === "") return 1;
        if (y == null || y === "") return -1;
        return (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true })) * sort.dir;
      });
    }
    return out;
  }, [rows, term, sort, active, columns, searchKeys]);

  const hasActions = Boolean(edit || actions?.length);
  return (
    <div className="card flush">
      {!compact && <div className="table-tools">
        <input type="search" aria-label="Search this table" placeholder="Search…" value={term} onChange={(e) => setTerm(e.target.value)} />
        {filters?.map((f) => {
          const opts = f.options ?? [...new Set(rows.map((r) => String(r[f.key] ?? "")).filter(Boolean))].sort().map((v) => ({ value: v, label: v.replace(/_/g, " ") }));
          return (
            <select key={f.key} aria-label={`Filter by ${f.label}`} value={active[f.key] ?? ""} onChange={(e) => setActive((s) => ({ ...s, [f.key]: e.target.value }))}>
              <option value="">All {f.label.toLowerCase()}</option>
              {opts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          );
        })}
        <span className="muted small" style={{ marginLeft: "auto" }} aria-live="polite">{view.length} of {rows.length}</span>
        {exportHref && <a className="btn sm" href={exportHref}>Export CSV</a>}
        {toolbar}
      </div>}
      {view.length === 0 ? (
        compact ? <p className="muted" style={{ margin: 0, padding: "14px 18px" }}>{empty ?? "Nothing recorded yet."}</p> : <div className="empty"><b>{rows.length ? "No matching records" : "Nothing here yet"}</b>{rows.length ? "Adjust the search or filters." : empty ?? "Records will appear here once they are added."}</div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                {columns.map((c) => (
                  <th key={c.key} className={c.hideSm ? "hide-sm" : ""} aria-sort={sort?.key === c.key ? (sort.dir === 1 ? "ascending" : "descending") : undefined}>
                    <button type="button" onClick={() => setSort((s) => (s?.key === c.key ? (s.dir === 1 ? { key: c.key, dir: -1 } : null) : { key: c.key, dir: 1 }))}>
                      {c.label}<span aria-hidden="true">{sort?.key === c.key ? (sort.dir === 1 ? "▲" : "▼") : ""}</span>
                    </button>
                  </th>
                ))}
                {hasActions && <th><span className="sr-only">Actions</span></th>}
              </tr>
            </thead>
            <tbody>
              {view.map((r) => (
                <tr key={String(r.id ?? r.key)}>
                  {columns.map((c) => {
                    const v = r[c.key];
                    let cell: ReactNode;
                    if (c.type === "badge") cell = <Badge value={v} />;
                    else if (c.type === "progress") {
                      const total = Number(r[c.totalKey ?? ""] ?? 0);
                      cell = total ? (<span className="row" style={{ gap: 8, flexWrap: "nowrap" }}><span className="progress" style={{ flex: 1 }}><i style={{ width: `${(Number(v) / total) * 100}%` }} /></span><span className="small muted">{String(v)}/{total}</span></span>) : <span className="muted">—</span>;
                    } else cell = fmt(c.type, v);
                    return <td key={c.key} className={c.hideSm ? "hide-sm" : ""}>{c.href && v != null && v !== "" ? <a href={fill(c.href, r)}>{cell}</a> : cell}</td>;
                  })}
                  {hasActions && (
                    <td className="actions">
                      {edit && (!edit.showIf || Boolean(r[edit.showIf])) && <button type="button" className="btn sm" onClick={() => setEditing(r)}>{edit.label ?? "Edit"}</button>}
                      {actions?.filter((a) => !a.showIf || a.showIf.in.includes(String(r[a.showIf.key]))).map((a) => (
                        <ActionButton key={a.label} small spec={{ ...a, url: fill(a.url, r), body: a.withVersion ? { ...(a.body ?? {}), version: r.version } : a.body }} />
                      ))}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && edit && (
        <FormModal spec={{ ...edit.spec, url: fill(edit.url, editing), method: "PATCH", extra: { ...(edit.spec.extra ?? {}), version: editing.version } }} initial={editing} onClose={() => setEditing(null)} />
      )}
    </div>
  );
}
