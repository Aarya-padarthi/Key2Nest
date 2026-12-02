import { api } from "@/lib/http";
import { notFound } from "@/lib/errors";
import { METRIC_MODULES, moduleMetrics, type MetricModule } from "@/lib/services/dashboard";

// Each module's figures require that module's own permission (checked in the service).
export const GET = api<undefined, { module: string }>({ perm: null }, async ({ db, user, params }) => {
  if (!(METRIC_MODULES as readonly string[]).includes(params.module)) throw notFound("Module");
  return moduleMetrics(db, user, params.module as MetricModule);
});
