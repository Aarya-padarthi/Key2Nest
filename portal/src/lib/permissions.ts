export const MODULES = [
  "employees", "personnel", "onboarding", "wiki", "documents", "announcements", "tasks",
  "compliance", "mortgage", "finance", "admin", "audit", "security",
] as const;
export const ACTIONS = ["view", "view_all", "create", "edit", "approve", "export", "archive", "delete", "manage"] as const;
export type Module = (typeof MODULES)[number];
export type Action = (typeof ACTIONS)[number];
export type Perm = `${Module}.${Action}`;

export const MODULE_LABELS: Record<Module, string> = {
  employees: "Employee directory", personnel: "Confidential personnel records", onboarding: "Onboarding",
  wiki: "K2N Wiki", documents: "Documents", announcements: "Announcements", tasks: "Tasks",
  compliance: "Compliance & licensing", mortgage: "Mortgage operations", finance: "Finance & accounting",
  admin: "Administration", audit: "Audit log", security: "Cybersecurity",
};

export type SessionUser = {
  id: string;
  sessionId: string;
  csrf: string;
  email: string;
  name: string;
  role: string;
  employeeId: string | null;
  perms: string[];
};

export function can(user: Pick<SessionUser, "perms">, perm: Perm): boolean {
  return user.perms.includes(perm);
}
