"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import Image from "next/image";
import { usePathname, useRouter } from "next/navigation";
import { apiFetch, ToastProvider } from "./ui";

export type NavGroup = { title: string; items: { href: string; label: string; icon: string; match?: string[] }[] };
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

/** A button with a dismissable panel (click away or Escape closes it). */
function Popover({ trigger, children }: { trigger: (open: boolean, toggle: () => void) => ReactNode; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  return (
    <div style={{ position: "relative" }} ref={ref}>
      {trigger(open, () => setOpen((o) => !o))}
      {open && children(() => setOpen(false))}
    </div>
  );
}

/** Global search. Results come from the server and contain only records the user may open. */
export function SearchBox({ large }: { large?: boolean }) {
  const router = useRouter();
  const [term, setTerm] = useState("");
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    const away = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", esc);
    };
  }, []);

  function change(value: string) {
    setTerm(value);
    setOpen(true);
    setHits(null);
    if (timer.current) clearTimeout(timer.current);
    const t = value.trim();
    if (t.length < 2) return;
    const mine = ++seq.current;
    timer.current = setTimeout(() => {
      apiFetch<Hit[]>(`/api/search?q=${encodeURIComponent(t)}`)
        .then((r) => { if (mine === seq.current) setHits(r); })
        .catch(() => { if (mine === seq.current) setHits([]); });
    }, 220);
  }

  return (
    <div className={`search ${large ? "search-lg" : ""}`} ref={ref} role="search">
      <Icon name="search" />
      <input type="search" aria-label={large ? "Search Key2Nest" : "Search the portal"} placeholder={large ? "Search people, knowledge and documents…" : "Search…"} value={term}
        onChange={(e) => change(e.target.value)} onFocus={() => setOpen(true)}
        onKeyDown={(e) => { if (e.key === "Enter" && hits?.[0]) { setOpen(false); router.push(hits[0].href); } }} />
      {open && term.trim().length >= 2 && (
        <div className="pop left" aria-live="polite">
          {hits === null ? <div className="pop-item muted">Searching…</div>
            : hits.length === 0 ? <div className="pop-item muted">No results you have access to.</div>
            : hits.map((h, i) => (
              <Link key={i} href={h.href} className="pop-item" onClick={() => setOpen(false)}>
                <span className="badge" style={{ marginRight: 8 }}>{h.type}</span>{h.title}
                {h.detail && <span className="muted small"> · {h.detail}</span>}
              </Link>
            ))}
        </div>
      )}
    </div>
  );
}

export function Shell({ user, nav, quick, children }: {
  user: { name: string; email: string; roleName: string };
  nav: NavGroup[];
  quick: { href: string; label: string }[];
  children: ReactNode;
}) {
  const pathname = usePathname();
  const [drawer, setDrawer] = useState(false);
  const [notes, setNotes] = useState<Note[]>([]);

  const loadNotes = useCallback(() => {
    apiFetch<Note[]>("/api/notifications").then(setNotes).catch(() => {});
  }, []);
  useEffect(() => { loadNotes(); }, [loadNotes, pathname]);

  const unread = notes.filter((n) => !n.read_at).length;
  const initials = user.name.split(/\s+/).map((p) => p[0]).slice(0, 2).join("").toUpperCase();
  const under = (href: string) => (href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(href + "/"));
  // An area is current on its own pages and on the pages it groups.
  const current = nav.flatMap((g) => g.items).find((i) => under(i.href) || (i.match ?? []).some(under))?.href;

  async function logout() {
    await apiFetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    // A full reload is intended: it discards every piece of in-memory state from the session.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign("/login");
  }

  return (
    <ToastProvider>
      <a href="#main" className="sr-only">Skip to content</a>
      <div className="shell">
        <aside className={`sidebar ${drawer ? "open" : ""}`} aria-label="Primary">
          <Link href="/" className="brand" aria-label="Key2Nest Home Loans — portal home" onClick={() => setDrawer(false)}>
            <Image src="/brand/Logo_DV-1x.png" alt="Key2Nest Home Loans" width={74} height={74} priority />
            <span>Internal<br />Portal</span>
          </Link>
          <nav className="nav">
            {nav.map((g) => (
              <div key={g.title}>
                {g.title && <div className="nav-group">{g.title}</div>}
                {g.items.map((i) => (
                  <Link key={i.href} href={i.href} aria-current={current === i.href ? "page" : undefined} onClick={() => setDrawer(false)}><Icon name={i.icon} />{i.label}</Link>
                ))}
              </div>
            ))}
          </nav>
          <div className="sidebar-foot">Internal use only<br />Development · synthetic data</div>
        </aside>
        {drawer && <div className="scrim" style={{ zIndex: 65 }} onClick={() => setDrawer(false)} aria-hidden="true" />}
        <div className="main">
          <header className="topbar">
            <button type="button" className="icon-btn menu-btn" aria-label="Open navigation" aria-expanded={drawer} onClick={() => setDrawer(true)}><Icon name="menu" /></button>
            <SearchBox key={pathname} />
            <span style={{ flex: 1 }} />
            {quick.length > 0 && (
              <Popover trigger={(open, toggle) => <button type="button" className="btn primary" aria-haspopup="menu" aria-expanded={open} onClick={toggle}><Icon name="plus" /><span className="hide-sm">Quick actions</span></button>}>
                {(close) => <div className="pop end" role="menu">{quick.map((q) => <Link key={q.href} href={q.href} role="menuitem" className="pop-item" onClick={close}>{q.label}</Link>)}</div>}
              </Popover>
            )}
            <Popover trigger={(open, toggle) => (
              <button type="button" className="icon-btn" aria-label={`Notifications, ${unread} unread`} aria-expanded={open} onClick={toggle}>
                <Icon name="bell" />{unread > 0 && <span className="dot">{unread}</span>}
              </button>
            )}>
              {(close) => (
                <div className="pop end" style={{ width: 340, maxWidth: "calc(100vw - 28px)" }}>
                  <div className="pop-head">Notifications
                    {unread > 0 && <button type="button" className="btn sm" onClick={() => apiFetch("/api/notifications", { method: "POST", body: {} }).then(loadNotes).catch(() => {})}>Mark all read</button>}
                  </div>
                  {notes.length === 0 ? <div className="pop-item muted">You have no notifications.</div> : notes.map((n) => (
                    <Link key={n.id} href={n.href ?? "/"} className="pop-item" onClick={close} style={{ fontWeight: n.read_at ? 400 : 600 }}>
                      {n.title}{n.body && <span className="muted small" style={{ display: "block", fontWeight: 400 }}>{n.body}</span>}
                    </Link>
                  ))}
                </div>
              )}
            </Popover>
            <Popover trigger={(open, toggle) => <button type="button" className="avatar" aria-label={`Account menu for ${user.name}`} aria-haspopup="menu" aria-expanded={open} onClick={toggle}>{initials}</button>}>
              {(close) => (
                <div className="pop end" role="menu">
                  <div className="pop-item" style={{ cursor: "default" }}><b>{user.name}</b><span className="muted small" style={{ display: "block" }}>{user.email}<br />{user.roleName}</span></div>
                  <Link href="/profile" role="menuitem" className="pop-item" onClick={close}>My profile</Link>
                  <button type="button" role="menuitem" className="pop-item" onClick={logout}>Sign out</button>
                </div>
              )}
            </Popover>
          </header>
          <main className="content" id="main">{children}</main>
        </div>
      </div>
    </ToastProvider>
  );
}
