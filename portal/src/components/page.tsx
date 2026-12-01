import Link from "next/link";
import type { ReactNode } from "react";

export function PageHead({ title, crumbs = [], description, actions, eyebrow }: {
  title: string; crumbs?: { label: string; href?: string }[]; description?: ReactNode; actions?: ReactNode; eyebrow?: string;
}) {
  return (
    <>
      <nav className="crumbs" aria-label="Breadcrumb">
        <Link href="/">Home</Link>
        {crumbs.map((c) => (
          <span key={c.label} className="row" style={{ gap: 6 }}>
            <span aria-hidden="true">/</span>{c.href ? <Link href={c.href}>{c.label}</Link> : <span>{c.label}</span>}
          </span>
        ))}
        <span aria-hidden="true">/</span><span aria-current="page">{title}</span>
      </nav>
      <div className="page-head">
        <div>
          {eyebrow && <div className="eyebrow">{eyebrow}</div>}
          <h1>{title}</h1>
          {description && <p>{description}</p>}
        </div>
        {actions && <div className="row">{actions}</div>}
      </div>
    </>
  );
}

export function Tabs({ base, tabs, current }: { base: string; tabs: { key: string; label: string }[]; current: string }) {
  return (
    <nav className="tabs" aria-label="Sections">
      {tabs.map((t) => <Link key={t.key} href={`${base}?tab=${t.key}`} aria-current={t.key === current ? "page" : undefined}>{t.label}</Link>)}
    </nav>
  );
}

export function Denied({ what = "this page" }: { what?: string }) {
  return (
    <div className="card empty" role="alert">
      <b>Access restricted</b>
      Your role does not include access to {what}. If you need it for your work, ask a portal administrator.
      <div style={{ marginTop: 14 }}><Link className="btn" href="/">Back to home</Link></div>
    </div>
  );
}

export function Pending({ children }: { children: ReactNode }) {
  return <div className="notice warn" role="note"><b>Pending configuration.</b> {children}</div>;
}
export function Synthetic() {
  return <div className="notice info" role="note">All records shown are <b>synthetic development data</b>, not actual Key2Nest information.</div>;
}
