import Link from "next/link";
import { can, type SessionUser } from "@/lib/permissions";
import { seesPeople } from "@/lib/nav";

/** Section navigation inside an area. Each entry is offered only to people permitted to use it. */
function Bar({ items, current, label }: { items: { key: string; href: string; label: string }[]; current: string; label: string }) {
  if (items.length < 2) return null;
  return (
    <nav className="tabs" aria-label={label}>
      {items.map((t) => <Link key={t.key} href={t.href} aria-current={t.key === current ? "page" : undefined}>{t.label}</Link>)}
    </nav>
  );
}

export function PeopleTabs({ user, current }: { user: SessionUser; current: "directory" | "onboarding" | "licensing" | "training" }) {
  const wide = seesPeople(user);
  return <Bar label="People sections" current={current} items={[
    ...(wide && can(user, "employees.view") ? [{ key: "directory", href: "/employees", label: "Employees" }] : [{ key: "directory", href: "/profile", label: "My profile" }]),
    ...(can(user, "onboarding.view") ? [{ key: "onboarding", href: "/onboarding", label: "MLO onboarding" }] : []),
    { key: "licensing", href: "/compliance?tab=licensing", label: wide && can(user, "compliance.view") ? "Licensing" : "My licences" },
    { key: "training", href: "/compliance?tab=training", label: wide && can(user, "compliance.view") ? "Training & certifications" : "My training" },
  ]} />;
}

export function KnowledgeTabs({ user, current }: { user: SessionUser; current: "overview" | "articles" | "documents" | "announcements" }) {
  return <Bar label="Knowledge sections" current={current} items={[
    { key: "overview", href: "/knowledge", label: "Overview" },
    ...(can(user, "wiki.view") ? [{ key: "articles", href: "/wiki", label: "Articles & policies" }] : []),
    ...(can(user, "documents.view") ? [{ key: "documents", href: "/documents", label: "Documents" }] : []),
    ...(can(user, "announcements.view") ? [{ key: "announcements", href: "/announcements", label: "Announcements" }] : []),
  ]} />;
}
