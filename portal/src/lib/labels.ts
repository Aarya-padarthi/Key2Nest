export const opts = (values: readonly string[]) => values.map((v) => ({ value: v, label: v.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()) }));

/** The onboarding tracker's own words for each step status: [label, badge tone]. */
export const STEP_STATUS: Record<string, [string, string]> = {
  blocked: ["Not started · after earlier steps", ""], ready: ["Not started", ""], in_progress: ["In progress", "info"], waiting: ["Waiting", "warn"],
  exception: ["Blocked", "err"], completed: ["Done", "ok"], skipped: ["N/A", ""],
};
