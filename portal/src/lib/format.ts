/** Display formatting shared by server-rendered pages and client components. */
export type FormatType = "text" | "date" | "datetime" | "badge" | "money" | "bool" | "list" | "progress";

// ASSUMPTION: display time zone defaults to US Central until the company confirms its preference.
const TZ = process.env.NEXT_PUBLIC_K2N_TIMEZONE || "America/Chicago";

export function fmt(type: FormatType | undefined, v: unknown): string {
  if (v == null || v === "") return "—";
  if (type === "date") {
    const iso = v instanceof Date ? v.toISOString() : String(v);
    return new Date(iso.slice(0, 10) + "T00:00:00Z").toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" });
  }
  if (type === "datetime") return new Date(v as string).toLocaleString("en-US", { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: TZ, timeZoneName: "short" });
  if (type === "money") return (Number(v) / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
  if (type === "bool") return v ? "Yes" : "No";
  if (type === "list") return Array.isArray(v) ? v.join(", ") || "—" : String(v);
  return String(v);
}
