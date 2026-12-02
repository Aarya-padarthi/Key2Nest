export const MODULES = [
  "employees", "personnel", "onboarding", "wiki", "documents", "announcements", "tasks",
  "compliance", "mortgage", "finance", "admin", "audit", "security", "access",
] as const;
export const ACTIONS = ["view", "view_all", "create", "edit", "approve", "export", "archive", "delete", "manage"] as const;
export type Module = (typeof MODULES)[number];
export type Action = (typeof ACTIONS)[number];
export type Perm = `${Module}.${Action}`;

export const MODULE_LABELS: Record<Module, string> = {
  employees: "Employee directory", personnel: "Confidential personnel records", onboarding: "Onboarding",
  wiki: "K2N Wiki", documents: "Documents", announcements: "Announcements", tasks: "Tasks",
  compliance: "Compliance & licensing", mortgage: "Mortgage operations", finance: "Finance & accounting",
  admin: "System configuration", audit: "Audit log", security: "Cybersecurity", access: "Users & security profiles",
};

export type SessionUser = {
  id: string;
  sessionId: string;
  csrf: string;
  email: string;
  name: string;
  /** Security profile key and display name. */
  role: string;
  roleName: string;
  /** Full-access profile (Super Admin). Still authenticated, validated and audited like everyone else. */
  full: boolean;
  dashboard: "management" | "admin" | "personal";
  employeeId: string | null;
  perms: string[];
};

export function can(user: Pick<SessionUser, "perms">, perm: Perm): boolean {
  return user.perms.includes(perm);
}

/** Employee type keys are data (table employee_types); this is only their shape. */
export const TYPE_KEY = /^[a-z][a-z0-9_]{1,40}$/;
