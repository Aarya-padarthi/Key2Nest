import type { Db } from "@/lib/db";
import type { SessionUser } from "@/lib/permissions";
import { moduleMetrics, type Metric, type MetricModule } from "@/lib/services/dashboard";

/** Loads a module's figures, or nothing when the viewer is not entitled to them. */
export async function loadMetrics(db: Db, user: SessionUser, module: MetricModule): Promise<Metric[]> {
  return moduleMetrics(db, user, module).catch(() => []);
}

export function MetricStrip({ metrics, label }: { metrics: Metric[]; label: string }) {
  if (!metrics.length) return null;
  return (
    <section className="metrics" aria-label={label}>
      {metrics.map((m) => (
        <div key={m.label} className={`metric ${m.tone ?? ""} ${m.value ? "nonzero" : ""}`}><b>{m.value}</b><span>{m.label}</span></div>
      ))}
    </section>
  );
}
