import { NavLink, useLocation } from 'react-router-dom';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { usePref } from '@nestin/shared';
import type { MenuEntry } from './permissions';

/** Icone a tratto (24×24) per ogni sezione del menu. */
export const ICONS: Record<string, string> = {
  '/': 'M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z',
  '/task': 'M9 6h11M9 12h11M9 18h11M3.5 6l1.5 1.5L7.5 5M3.5 12l1.5 1.5L7.5 11M3.5 18l1.5 1.5L7.5 17',
  '/presenze': 'M9 11l3 3 8-8M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9',
  '/diario': 'M4 4h11a3 3 0 0 1 3 3v13H7a3 3 0 0 1-3-3zM4 17a3 3 0 0 1 3-3h11M8 8h6',
  '/bambini': 'M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c0-4 4-6 8-6s8 2 8 6',
  '/comunicazioni': 'M4 5h16v11H8l-4 4zM8 9h8M8 12h5',
  '/settimana': 'M3 5h18v15H3zM3 9h18M8 9v11M13 9v11M18 9v11M7 2v4M17 2v4',
  '/agenda': 'M4 6h16v15H4zM4 10h16M8 3v4M16 3v4M8 14h3',
  '/colloqui': 'M3 5h12v8H7l-4 3zM9 16v1h8l4 3V9h-3',
  '/pasti': 'M7 3v8M5 3v5a2 2 0 0 0 4 0V3M7 11v10M17 3c-2 2-3 5-3 8h3v10',
  '/rette': 'M3 6h18v12H3zM3 10h18M7 15h4',
  '/corsi': 'M12 4l10 5-10 5L2 9zM6 11v5c3 2 9 2 12 0v-5',
  '/fatturazione': 'M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h7',
  '/economico': 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  '/classi': 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  '/impostazioni': 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19 12l2-1-1-3-2 .3-1.5-1.5L17 5l-3-1-1 2h-2L10 4 7 5l.5 1.8L6 8.3 4 8l-1 3 2 1v0l-2 1 1 3 2-.3 1.5 1.5L7 19l3 1 1-2h2l1 2 3-1-.5-1.8 1.5-1.5 2 .3 1-3z',
  '/permessi': 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM9 12l2 2 4-4',
  '/moduli': 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM17 14v6M14 17h6',
  '/utenti': 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21c0-4 3-6 7-6s7 2 7 6M17 11a3 3 0 1 0 0-6M22 21c0-3-2-5-5-5.5'
};

export function NavIcon({ d }: { d: string }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

const MOBILE = '(max-width: 900px)';

/**
 * Stato del menu laterale. Su computer il menu si allarga o si riduce alle sole icone
 * e la scelta resta salvata sul tuo account (Supabase, non nel browser); su telefono è un pannello che scorre sopra la pagina.
 */
export function useSidebar() {
  const [open, setOpen] = usePref<boolean>('menuAperto', true);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [isMobile, setIsMobile] = useState(() => typeof window !== 'undefined' && window.matchMedia(MOBILE).matches);

  useEffect(() => {
    const mq = window.matchMedia(MOBILE);
    const on = () => { setIsMobile(mq.matches); setMobileOpen(false); };
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMobileOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mobileOpen]);

  const expanded = isMobile ? mobileOpen : open;
  const toggle = () => (isMobile ? setMobileOpen((v) => !v) : setOpen(!open));
  return { expanded, isMobile, mobileOpen, toggle, closeMobile: () => setMobileOpen(false) };
}

export function MenuButton({ expanded, onClick, close }: { expanded: boolean; onClick: () => void; close?: boolean }) {
  return (
    <button type="button" className="menu-btn" onClick={onClick} aria-controls="menu-laterale" aria-expanded={expanded}
      aria-label={expanded ? 'Chiudi il menu' : 'Apri il menu'} title={expanded ? 'Chiudi il menu' : 'Apri il menu'}>
      <NavIcon d={close ? 'M6 6l12 12M18 6L6 18' : expanded ? 'M15 6l-6 6 6 6' : 'M4 6h16M4 12h16M4 18h16'} />
    </button>
  );
}

export function Sidebar({ items, expanded, isMobile, onNavigate, children }: {
  items: MenuEntry[]; expanded: boolean; isMobile: boolean; onNavigate: () => void; children?: ReactNode;
}) {
  const { pathname } = useLocation();
  const hidden = isMobile && !expanded;
  return (
    <>
      {isMobile && expanded && <div className="side-scrim" onClick={onNavigate} aria-hidden="true" />}
      <aside id="menu-laterale" className={`side${expanded ? ' open' : ' mini'}`} aria-hidden={hidden || undefined}
        {...(hidden ? { inert: '' } : {})}>
        {isMobile && (
          <div className="side-head">
            <span>Menu</span>
            <MenuButton expanded close onClick={onNavigate} />
          </div>
        )}
        <nav className="side-nav" aria-label="Sezioni">
          {items.map((i) => (
            <NavLink key={i.id} to={i.path} end onClick={isMobile ? onNavigate : undefined}
              title={expanded ? undefined : i.label} className={() => (i.paths.includes(pathname) ? 'active' : '')}
              aria-current={i.paths.includes(pathname) ? 'page' : undefined}>
              <NavIcon d={ICONS[i.icon] ?? ICONS['/']} />
              <span className="side-label">{i.label}</span>
            </NavLink>
          ))}
        </nav>
        {children && <div className="side-foot">{children}</div>}
      </aside>
    </>
  );
}

/** Linguette in cima a una pagina che fa parte di una voce accorpata (es. Colloqui: Calendario | Slot). */
export function PageTabs({ tabs }: { tabs: { path: string; label: string }[] }) {
  const { pathname } = useLocation();
  const ref = useRef<HTMLElement>(null);
  /** Su telefono le linguette scorrono: quella aperta resta in vista. */
  useEffect(() => {
    const el = ref.current?.querySelector<HTMLElement>('a.active');
    const nav = ref.current;
    if (el && nav) nav.scrollLeft = el.offsetLeft - (nav.clientWidth - el.offsetWidth) / 2;
  }, [pathname]);
  return (
    <nav ref={ref} className="page-tabs" aria-label="Pagine di questa voce">
      {tabs.map((t) => (
        <NavLink key={t.path} to={t.path} end className={({ isActive }) => (isActive ? 'active' : '')}>{t.label}</NavLink>
      ))}
    </nav>
  );
}
