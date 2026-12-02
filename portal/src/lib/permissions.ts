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

export const RECORD_GROUPS = ["founder", "admin", "loan_officer", "staff"] as const;
export const RECORD_GROUP_LABELS: Record<string, string> = { founder: "Partners / Founders", admin: "Admins", loan_officer: "Loan Officers", staff: "Other staff" };
