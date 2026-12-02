import { can, type SessionUser } from "./permissions";
import type { NavGroup } from "@/components/shell";

/** Who gets the Admin area: people with an administrative responsibility, never ordinary employees. */
export function hasAdminArea(u: SessionUser): boolean {
  return can(u, "access.view") || can(u, "onboarding.manage") || can(u, "admin.view") || can(u, "audit.view");
}
/** People with a record scope beyond their own record see People; everyone else sees My Profile. */
export function seesPeople(u: SessionUser): boolean {
  return u.full || u.dashboard !== "personal";
}

/**
 * Four primary areas. Deferred modules (mortgage operations, finance, cybersecurity, tasks,
 * approvals) have no navigation entry; their pages and APIs remain permission-checked.
 */
export function buildNav(u: SessionUser): { nav: NavGroup[]; quick: { href: string; label: string }[] } {
  const items = [
    { href: "/", label: "Home", icon: "home", match: [] as string[] },
    seesPeople(u) && can(u, "employees.view")
      ? { href: "/employees", label: "People", icon: "people", match: ["/onboarding", "/compliance", "/profile"] }
      : { href: "/profile", label: "My Profile", icon: "people", match: ["/employees", "/onboarding", "/compliance"] },
    ...(can(u, "wiki.view") || can(u, "documents.view") || can(u, "announcements.view")
      ? [{ href: "/knowledge", label: "Knowledge", icon: "book", match: ["/wiki", "/documents", "/announcements", "/help", "/approvals"] }] : []),
    ...(hasAdminArea(u) ? [{ href: "/admin", label: "Admin", icon: "lock", match: [] as string[] }] : []),
  ];
  const quick = [
    ...(can(u, "employees.create") ? [{ href: "/employees?new=1", label: "Add employee" }] : []),
    ...(can(u, "announcements.create") ? [{ href: "/announcements/manage?new=1", label: "New announcement" }] : []),
    ...(can(u, "wiki.create") ? [{ href: "/wiki/new", label: "New article" }] : []),
    ...(can(u, "documents.create") ? [{ href: "/documents?link=1", label: "Add document link" }] : []),
  ];
  return { nav: [{ title: "", items }], quick };
}
