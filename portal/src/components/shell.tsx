"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import Image from "next/image";
import { usePathname, useRouter } from "next/navigation";
import { apiFetch, ToastProvider } from "./ui";

export type NavGroup = { title: string; items: { href: string; label: string; icon: string }[] };
type Hit = { type: string; title: string; detail: string | null; href: string };
type Note = { id: string; title: string; body: string | null; href: string | null; read_at: string | null; created_at: string };

const ICONS: Record<string, string> = {
  home: "M3 11.5 12 4l9 7.5M5.5 10v9.5h13V10",
  tasks: "M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2",
  check: "M4 12.5 9.5 18 20 6.5",
  megaphone: "M4 10v4l10 4V6L4 10Zm10-2c2.5 0 4 1.8 4 4s-1.5 4-4 4M7 15v4h3v-3",
  book: "M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3V4Zm0 13a3 3 0 0 1 3-3h11",
  folder: "M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z",
  people: "M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Zm-6 9c0-3.3 2.7-6 6-6s6 2.7 6 6M16 4.5a3.5 3.5 0 0 1 0 6.5M18 14.5c1.8.9 3 2.9 3 5.5",
  flow: "M5 5h5v5H5V5Zm9 9h5v5h-5v-5ZM7.5 10v4.5H14M10 7.5h6.5V14",
  shield: "M12 3 5 6v6c0 4.5 3 7.5 7 9 4-1.5 7-4.5 7-9V6l-7-3Zm-3 9 2 2 4-4",
  bank: "M3 9.5 12 4l9 5.5M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 20h18",
  coins: "M12 6c4 0 7-1 7-2.5S16 1 12 1 5 2 5 3.5 8 6 12 6Zm7-2.5V9c0 1.5-3 2.5-7 2.5S5 10.5 5 9V3.5M19 9v5.5c0 1.5-3 2.5-7 2.5s-7-1-7-2.5V9M19 14.5V20c0 1.5-3 2.5-7 2.5S5 21.5 5 20v-5.5",
  cog: "M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Zm8-3.5 1.5-1-1.5-3-1.8.5a7 7 0 0 0-1.5-.9L16.5 5h-3l-.5 2a7 7 0 0 0-1.5.9L9.7 7.5 8 10.5l1.5 1a7 7 0 0 0 0 1.8L8 14.5l1.7 3 1.8-.5c.5.4 1 .7 1.5.9l.5 2h3l.3-2c.5-.2 1-.5 1.5-.9l1.7.5 1.5-3-1.5-1.2c.1-.6.1-1.2 0-1.8Z",
  lock: "M6 11h12v9H6v-9Zm2.5 0V8a3.5 3.5 0 0 1 7 0v3",
  log: "M6 3h9l4 4v14H6V3Zm8 0v5h5M9 12h7M9 16h7",
  plug: "M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0V8Zm6 9v4",
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14Zm5-2 5 5",
  bell: "M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15L6 16Zm4 4.5h4",
  plus: "M12 5v14M5 12h14",
  menu: "M4 6h16M4 12h16M4 18h16",
};
export function Icon({ name }: { name: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={ICONS[name] ?? ICONS.home} />
    </svg>
  );
}

function usePopover() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  return { open, setOpen, ref };
}

export function Shell({ user, nav, quick, children }: {
  user: { name: string; email: string; roleName: string };
  nav: NavGroup[];
  quick: { href: string; label: string }[];
  children: ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [drawer, setDrawer] = useState(false);
  const [term, setTerm] = useState("");
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [notes, setNotes] = useState<Note[]>([]);
  const search = usePopover(), bell = usePopover(), add = usePopover(), me = usePopover();
  const closeSearch = search.setOpen;

  useEffect(() => { setDrawer(false); closeSearch(false); }, [pathname, closeSearch]);

  const loadNotes = useCallback(() => {
    apiFetch<Note[]>("/api/notifications").then(setNotes).catch(() => {});
  }, []);
  useEffect(() => { loadNotes(); }, [loadNotes, pathname]);

  useEffect(() => {
    const t = term.trim();
    if (t.length < 2) { setHits(null); return; }
    setSearching(true);
    const h = setTimeout(() => {
      apiFetch<Hit[]>(`/api/search?q=${encodeURIComponent(t)}`).then(setHits).catch(() => setHits([])).finally(() => setSearching(false));
    }, 220);
    return () => clearTimeout(h);
  }, [term]);

  const unread = notes.filter((n) => !n.read_at).length;
  const initials = user.name.split(/\s+/).map((p) => p[0]).slice(0, 2).join("").toUpperCase();
  const isCurrent = (href: string) => (href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(href + "/"));
  // The most specific matching nav entry is the current one.
  const current = nav.flatMap((g) => g.items).filter((i) => isCurrent(i.href)).sort((a, b) => b.href.length - a.href.length)[0]?.href;

  async function logout() {
    await apiFetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    window.location.assign("/login");
  }

  return (
    <ToastProvider>
      <a href="#main" className="sr-only">Skip to content</a>
      <div className="shell">
        <aside className={`sidebar ${drawer ? "open" : ""}`} aria-label="Primary">
          <Link href="/" className="brand" aria-label="Key2Nest Home Loans — portal home">
            <Image src="/brand/Logo_DV-1x.png" alt="Key2Nest Home Loans" width={74} height={74} priority />
            <span>Internal<br />Portal</span>
          </Link>
          <nav className="nav">
            {nav.map((g) => (
              <div key={g.title}>
                <div className="nav-group">{g.title}</div>
                {g.items.map((i) => (
                  <Link key={i.href} href={i.href} aria-current={current === i.href ? "page" : undefined}><Icon name={i.icon} />{i.label}</Link>
                ))}
              </div>
            ))}
          </nav>
          <div className="sidebar-foot">Internal use only · Synthetic development data</div>
        </aside>
        {drawer && <div className="scrim" style={{ zIndex: 65 }} onClick={() => setDrawer(false)} aria-hidden="true" />}
        <div className="main">
          <header className="topbar">
            <button type="button" className="icon-btn menu-btn" aria-label="Open navigation" aria-expanded={drawer} onClick={() => setDrawer(true)}><Icon name="menu" /></button>
            <div className="search" ref={search.ref} role="search">
              <Icon name="search" />
              <input type="search" aria-label="Search the portal" placeholder="Search employees, wiki, documents, tasks…" value={term}
                onChange={(e) => { setTerm(e.target.value); search.setOpen(true); }} onFocus={() => search.setOpen(true)}
                onKeyDown={(e) => { if (e.key === "Enter" && hits?.[0]) router.push(hits[0].href); }} />
              {search.open && term.trim().length >= 2 && (
                <div className="pop left" aria-live="polite">
                  {searching && !hits ? <div className="pop-item muted">Searching…</div>
                    : hits && hits.length === 0 ? <div className="pop-item muted">No results you have access to.</div>
                    : hits?.map((h, i) => (
                      <Link key={i} href={h.href} className="pop-item">
                        <span className="badge" style={{ marginRight: 8 }}>{h.type}</span>{h.title}
                        {h.detail && <span className="muted small"> · {h.detail}</span>}
                      </Link>
                    ))}
                </div>
              )}
            </div>
            <span style={{ flex: 1 }} />
            {quick.length > 0 && (
              <div style={{ position: "relative" }} ref={add.ref}>
                <button type="button" className="btn primary" aria-haspopup="menu" aria-expanded={add.open} onClick={() => add.setOpen(!add.open)}><Icon name="plus" /><span className="hide-sm">Quick actions</span></button>
                {add.open && <div className="pop end" role="menu">{quick.map((q) => <Link key={q.href} href={q.href} role="menuitem" className="pop-item" onClick={() => add.setOpen(false)}>{q.label}</Link>)}</div>}
              </div>
            )}
            <div style={{ position: "relative" }} ref={bell.ref}>
              <button type="button" className="icon-btn" aria-label={`Notifications, ${unread} unread`} aria-expanded={bell.open} onClick={() => bell.setOpen(!bell.open)}>
                <Icon name="bell" />{unread > 0 && <span className="dot">{unread}</span>}
              </button>
              {bell.open && (
                <div className="pop end" style={{ width: 340 }}>
                  <div className="pop-head">Notifications
                    {unread > 0 && <button type="button" className="btn sm" onClick={() => apiFetch("/api/notifications", { method: "POST", body: {} }).then(loadNotes).catch(() => {})}>Mark all read</button>}
                  </div>
                  {notes.length === 0 ? <div className="pop-item muted">You have no notifications.</div> : notes.map((n) => (
                    <Link key={n.id} href={n.href ?? "/"} className="pop-item" onClick={() => bell.setOpen(false)} style={{ fontWeight: n.read_at ? 400 : 600 }}>
                      {n.title}{n.body && <span className="muted small" style={{ display: "block", fontWeight: 400 }}>{n.body}</span>}
                    </Link>
                  ))}
                </div>
              )}
            </div>
            <div style={{ position: "relative" }} ref={me.ref}>
              <button type="button" className="avatar" aria-label={`Account menu for ${user.name}`} aria-haspopup="menu" aria-expanded={me.open} onClick={() => me.setOpen(!me.open)}>{initials}</button>
              {me.open && (
                <div className="pop end" role="menu">
                  <div className="pop-item" style={{ cursor: "default" }}><b>{user.name}</b><span className="muted small" style={{ display: "block" }}>{user.email}<br />{user.roleName}</span></div>
                  <Link href="/profile" role="menuitem" className="pop-item" onClick={() => me.setOpen(false)}>My profile</Link>
                  <button type="button" role="menuitem" className="pop-item" onClick={logout}>Sign out</button>
                </div>
              )}
            </div>
          </header>
          <main className="content" id="main">{children}</main>
        </div>
      </div>
    </ToastProvider>
  );
}
