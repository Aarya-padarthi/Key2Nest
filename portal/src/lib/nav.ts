import { can, type SessionUser } from "./permissions";
import type { NavGroup } from "@/components/shell";

export function buildNav(u: SessionUser): { nav: NavGroup[]; quick: { href: string; label: string }[] } {
  const approver = can(u, "wiki.approve") || can(u, "announcements.approve") || can(u, "documents.archive");
  const groups: NavGroup[] = [
    { title: "Workspace", items: [
      { href: "/", label: "Home", icon: "home" },
      ...(can(u, "tasks.view") ? [{ href: "/tasks", label: "Tasks", icon: "tasks" }] : []),
      ...(approver ? [{ href: "/approvals", label: "Approvals", icon: "check" }] : []),
      ...(can(u, "announcements.view") ? [{ href: "/announcements", label: "Announcements", icon: "megaphone" }] : []),
      ...(can(u, "wiki.view") ? [{ href: "/wiki", label: "K2N Wiki", icon: "book" }] : []),
      ...(can(u, "documents.view") ? [{ href: "/documents", label: "Documents", icon: "folder" }] : []),
      ...(can(u, "wiki.view") ? [{ href: "/help", label: "Help & Support", icon: "book" }] : []),
    ] },
    { title: "People", items: [
      ...(can(u, "employees.view") ? [{ href: "/employees", label: "Employees", icon: "people" }] : []),
      ...(can(u, "onboarding.view") ? [{ href: "/onboarding", label: "Onboarding", icon: "flow" }] : []),
    ] },
    { title: "Operations", items: [
      { href: "/compliance", label: can(u, "compliance.view") ? "Compliance & Licensing" : "My Licences & Training", icon: "shield" },
      ...(can(u, "mortgage.view") ? [{ href: "/mortgage", label: "Mortgage Operations", icon: "bank" }] : []),
      ...(can(u, "finance.view") ? [{ href: "/finance", label: "Finance & Accounting", icon: "coins" }] : []),
    ] },
    { title: "Administration", items: [
      ...(can(u, "access.view") ? [{ href: "/admin", label: "Users & Security Profiles", icon: "lock" }] : []),
      ...(can(u, "onboarding.manage") ? [{ href: "/admin/workflows", label: "Workflow Configuration", icon: "flow" }] : []),
      ...(can(u, "security.view") ? [{ href: "/admin/security", label: "Cybersecurity", icon: "shield" }] : []),
      ...(can(u, "admin.view") ? [{ href: "/admin/system", label: "System & Integrations", icon: "plug" }] : []),
      ...(can(u, "audit.view") ? [{ href: "/admin/audit", label: "Audit Log", icon: "log" }] : []),
    ] },
  ];
  const quick = [
    ...(can(u, "employees.create") ? [{ href: "/employees?new=1", label: "Add employee" }] : []),
    ...(can(u, "tasks.create") ? [{ href: "/tasks?new=1", label: "New task" }] : []),
    ...(can(u, "wiki.create") ? [{ href: "/wiki/new", label: "New wiki article" }] : []),
    ...(can(u, "documents.create") ? [{ href: "/documents?new=1", label: "Upload document" }] : []),
    ...(can(u, "announcements.create") ? [{ href: "/announcements/manage?new=1", label: "New announcement" }] : []),
  ];
  return { nav: groups.filter((g) => g.items.length), quick };
}
