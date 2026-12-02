import Link from "next/link";
import { pageCtx } from "@/lib/page";
import { can, type Perm } from "@/lib/permissions";
import { hasAdminArea } from "@/lib/nav";
import { PageHead, Denied } from "@/components/page";
import { Icon } from "@/components/shell";

export const metadata = { title: "Admin" };

const SECTIONS: { title: string; items: { href: string; title: string; text: string; icon: string; perm: Perm }[] }[] = [
  { title: "People", items: [
    { href: "/employees", title: "Employee management", text: "Add and update employees.", icon: "people", perm: "employees.edit" },
    { href: "/onboarding", title: "MLO onboarding", text: "Track each new Loan Officer through the onboarding steps.", icon: "flow", perm: "onboarding.view" },
    { href: "/admin/workflows", title: "Workflow configuration", text: "Onboarding steps, named owners and what applies to each employee type.", icon: "cog", perm: "onboarding.manage" },
  ] },
  { title: "Access", items: [
    { href: "/admin/access", title: "Portal users & individual permissions", text: "Enable, suspend or deactivate access; grant or restrict individual permissions.", icon: "lock", perm: "access.view" },
    { href: "/admin/access?tab=profiles", title: "Security Profiles", text: "What each profile may see and do.", icon: "shield", perm: "access.view" },
    { href: "/admin/access?tab=types", title: "Employee Types", text: "The employee types offered when adding people.", icon: "people", perm: "access.view" },
  ] },
  { title: "Knowledge", items: [
    { href: "/wiki/manage", title: "Articles & policies", text: "Create, classify, submit and publish knowledge content.", icon: "book", perm: "wiki.edit" },
    { href: "/announcements/manage", title: "Announcements", text: "Draft and publish company announcements.", icon: "megaphone", perm: "announcements.create" },
    { href: "/documents", title: "Documents", text: "Add Drive links, classify documents and manage who can open them.", icon: "folder", perm: "documents.edit" },
    { href: "/approvals", title: "Pending approvals", text: "Content waiting for a second person's approval.", icon: "check", perm: "wiki.approve" },
  ] },
  { title: "System", items: [
    { href: "/admin/system", title: "System & integrations", text: "Connection status, configuration and health.", icon: "plug", perm: "admin.view" },
    { href: "/admin/audit", title: "Audit history", text: "Who changed what, and when.", icon: "log", perm: "audit.view" },
  ] },
];

export default async function Admin() {
  const { user } = await pageCtx();
  if (!hasAdminArea(user)) return <Denied what="administration" />;
  const sections = SECTIONS.map((s) => ({ ...s, items: s.items.filter((i) => can(user, i.perm)) })).filter((s) => s.items.length);
  return (
    <>
      <PageHead title="Admin" description="Everything administrative in one place. You see only the parts your security profile includes." />
      <div className="stack" style={{ gap: 26 }}>
        {sections.map((s) => (
          <section key={s.title} aria-label={s.title}>
            <h2 className="section-title">{s.title}</h2>
            <div className="areas">
              {s.items.map((i) => (
                <Link key={i.href} href={i.href} className="area">
                  <span className="area-icon"><Icon name={i.icon} /></span>
                  <span><b>{i.title}</b><span>{i.text}</span></span>
                </Link>
              ))}
            </div>
          </section>
        ))}
      </div>
    </>
  );
}
