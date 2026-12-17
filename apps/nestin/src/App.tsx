import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { BrandMark, PrivacyGateScreen, signOut, signOutIdle, usePrivacyGate, ChangePasswordScreen, ResetPasswordScreen, CloudAccount, DEMO_DATE, LoginScreen, isDemoMode, leaveDemoMode, useClasses, useClassesCloud, useCloud, useSchoolSectionsSync } from '@nestin/shared';
import { ROLE_LABEL, SECTIONS_MAP, buildMenu } from './permissions';
import { Utenti } from './pages/Utenti';
import { useStore, type Role } from './store';
import { Dashboard } from './pages/Dashboard';
import { Presenze } from './pages/Presenze';
import { Task } from './pages/Task';
import { Pasti } from './pages/Pasti';
import { Bambini } from './pages/Bambini';
import { Diario } from './pages/Diario';
import { Comunicazioni } from './pages/Comunicazioni';
import { InstallApp } from './InstallApp';
import { NotificationBell } from './Notifications';
import { TopStrip } from './TopStrip';
import { Rette } from './pages/Rette';
import { Economico } from './pages/Economico';
import { Corsi } from './pages/Corsi';
import { Fatturazione } from './pages/Fatturazione';
import { Colloqui } from './pages/Colloqui';
import { Classi } from './pages/Classi';
import { Impostazioni } from './pages/Impostazioni';
import { Agenda } from './pages/Agenda';
import { AgendaSettimanale } from './pages/AgendaSettimanale';
import { Permessi } from './pages/Permessi';
import { Moduli } from './pages/Moduli';
import { MenuButton, PageTabs, Sidebar, useSidebar } from './Sidebar';

const ITEMS = SECTIONS_MAP;
/** Vecchi indirizzi: la pagina Sezioni è stata unita a Moduli. */
const LEGACY: Record<string, string> = { '/sezioni': '/moduli' };

/** Minuti senza usare NestIN dopo i quali si esce (PC condivisi in segreteria). */
const IDLE_MINUTES = 30;
/**
 * Uscita automatica dopo IDLE_MINUTES senza mouse, tastiera o tocchi. Le schede aperte si scambiano
 * l'ultima attività (BroadcastChannel), così una scheda dimenticata non chiude quella in uso.
 * Nel browser non si salva niente.
 */
function useIdleLogout(active: boolean) {
  useEffect(() => {
    if (!active) return;
    let last = Date.now();
    const chan = typeof BroadcastChannel === 'function' ? new BroadcastChannel('nestin-activity') : null;
    chan?.addEventListener('message', (e) => { if (typeof e.data === 'number' && e.data > last) last = e.data; });
    let sent = 0;
    const mark = () => { last = Date.now(); if (last - sent > 15000) { sent = last; chan?.postMessage(last); } };
    const events = ['pointerdown', 'keydown', 'wheel', 'touchstart', 'mousemove'] as const;
    events.forEach((e) => window.addEventListener(e, mark, { passive: true }));
    const check = () => { if (Date.now() - last > IDLE_MINUTES * 60000) void signOutIdle(); };
    const timer = window.setInterval(check, 30000);
    document.addEventListener('visibilitychange', check);
    return () => {
      events.forEach((e) => window.removeEventListener(e, mark));
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
      chan?.close();
    };
  }, [active]);
}

export function App() {
  const { role, setRole, can, syncError } = useStore();
  const cloud = useCloud();
  useClassesCloud();
  /** Sezioni della scuola da Supabase: a ogni modifica l'app si ridisegna con i nuovi nomi. */
  const secVersion = useSchoolSectionsSync(cloud.role === 'staff' ? cloud.userId : null);
  const cls = useClasses();
  const { kids } = useStore();
  /** "Solo sezioni": ogni bambino resta nella classe della propria sezione (lo fa solo l'Amministratore). */
  useEffect(() => {
    if (cls.structure === 'solo_sezioni' && (cls.source === 'admin' || cls.source === 'local')) cls.syncSectionClasses(kids);
  }, [cls.structure, cls.source, cls.classes, kids, secVersion]); // eslint-disable-line react-hooks/exhaustive-deps
  const staffLogged = cloud.role === 'staff';
  const { pathname } = useLocation();
  /** Con "solo sezioni" la pagina Classi diventa "Sezioni e maestre". */
  const items = cls.structure === 'solo_sezioni'
    ? ITEMS.map((i) => (i.key === 'classi' ? { ...i, label: 'Sezioni e maestre', title: 'Sezioni e maestre' } : i))
    : ITEMS;
  const visible = items.filter((i) => can(i.key));
  const current = items.find((i) => i.path === (LEGACY[pathname] ?? pathname)) ?? items[0];
  const allowed = visible.some((i) => i.path === current.path);
  /** Menu con le voci accorpate; linguette se la pagina aperta fa parte di un gruppo. */
  const menuItems = buildMenu(visible);
  const tabs = allowed ? menuItems.find((m) => m.tabs && m.paths.includes(current.path))?.tabs : undefined;
  /** Prima sezione visibile: ci si torna se si apre una pagina non permessa. */
  const home = (visible.find((i) => i.key === 'panoramica') ?? visible.find((i) => i.key === 'colloqui') ?? visible[0])?.path ?? '/';
  /** Si entra solo dopo l'accesso; la modalità demo è possibile solo se il server non risponde. */
  const [demo, setDemo] = useState(isDemoMode);
  const menu = useSidebar();
  useIdleLogout(staffLogged);
  /** Informativa privacy per il personale: va confermata dopo ogni nuova versione pubblicata. */
  const privacy = usePrivacyGate('personale', staffLogged && !cloud.mustChangePassword);
  if (cloud.recovery) return <ResetPasswordScreen />;
  if (!staffLogged && !demo) return <LoginScreen onDemo={() => setDemo(true)} />;
  if (staffLogged && cloud.mustChangePassword) return <ChangePasswordScreen />;
  if (staffLogged && privacy.need && privacy.notice) return <PrivacyGateScreen variant="nestin" notice={privacy.notice} onAck={privacy.ack} onLogout={() => void signOut()} />;

  const roleBox = staffLogged ? (
    <span className="badge navy-soft" title="Ruolo del tuo account">{ROLE_LABEL[role]}{cloud.superuser ? ' · Superuser' : ''}</span>
  ) : (
    <label className="role" title="Demo senza accesso: prova le due viste">
      Vista demo
      <select value={role} onChange={(e) => setRole(e.target.value as Role)}>
        <option value="segreteria">{ROLE_LABEL.segreteria}</option>
        <option value="maestra">{ROLE_LABEL.maestra}</option>
      </select>
    </label>
  );
  /** Campanella: prenotazioni dei genitori, per chi ha Colloqui o Slot colloqui. */
  const bell = staffLogged && (can('agenda') || can('colloqui')) ? <NotificationBell /> : null;
  const accountBtn = staffLogged ? <CloudAccount who="gestore" /> : (
    <button type="button" className="btn outline" style={{ minHeight: 40, padding: '0 16px' }}
      onClick={() => { leaveDemoMode(); setDemo(false); }}>
      Esci dalla demo
    </button>
  );
  /** Data di oggi (con l'accesso) o data della demo. */
  const today = staffLogged
    ? new Intl.DateTimeFormat('it-IT', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Rome' }).format(new Date())
    : DEMO_DATE;
  /** Data breve per la fascia in alto (senza anno). */
  const shortDay = staffLogged
    ? new Intl.DateTimeFormat('it-IT', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/Rome' }).format(new Date())
    : DEMO_DATE.replace(/\s+\d{4}$/, '');

  return (
    <>
      <header className="topbar">
        <div className="topbar-in">
          <div className="row" style={{ gap: 12, alignItems: 'center' }}>
            <MenuButton expanded={menu.expanded} onClick={menu.toggle} />
            <BrandMark />
          </div>
          {!menu.isMobile && <TopStrip compact={false} dateLabel={shortDay} />}
          {menu.isMobile
            ? <div className="topbar-account" style={{ gap: 8, alignItems: 'center' }}>{bell}{staffLogged && accountBtn}</div>
            : <div className="row" style={{ gap: 12, alignItems: 'center' }}>{roleBox}{bell}{accountBtn}</div>}
        </div>
        {menu.isMobile && <div className="topstrip-row"><TopStrip compact dateLabel={shortDay} /></div>}
      </header>
      <div className={`shell${menu.expanded && !menu.isMobile ? '' : ' shell-mini'}`}>
      <Sidebar items={menuItems} expanded={menu.expanded} isMobile={menu.isMobile} onNavigate={menu.closeMobile}>
        {menu.isMobile && <div className="row" style={{ gap: 12, alignItems: 'center' }}>{roleBox}{!staffLogged && accountBtn}<InstallApp /></div>}
      </Sidebar>
      <main className="page">
        <div>
          <h1>{current.title}</h1>
          <div className="muted" style={{ marginTop: 2 }}>NestIN · <span style={{ textTransform: 'capitalize' }}>{today}</span>{staffLogged ? '' : ' · Demo con dati di esempio'}</div>
        </div>
        {tabs && <PageTabs tabs={tabs} />}
        {syncError && <div className="badge warn" role="status" style={{ whiteSpace: 'normal', alignSelf: 'flex-start' }}>{syncError}</div>}
        {allowed ? (
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/task" element={<Task />} />
            <Route path="/presenze" element={<Presenze />} />
            <Route path="/diario" element={<Diario />} />
            <Route path="/pasti" element={<Pasti />} />
            <Route path="/bambini" element={<Bambini />} />
            <Route path="/comunicazioni" element={<Comunicazioni />} />
            <Route path="/settimana" element={<AgendaSettimanale />} />
            <Route path="/agenda" element={<Agenda />} />
            <Route path="/colloqui" element={<Colloqui />} />
            <Route path="/rette" element={<Rette />} />
            <Route path="/corsi" element={<Corsi />} />
            <Route path="/fatturazione" element={<Fatturazione />} />
            <Route path="/economico" element={<Economico />} />
            <Route path="/classi" element={<Classi />} />
            <Route path="/impostazioni" element={<Impostazioni />} />
            <Route path="/utenti" element={<Utenti />} />
            <Route path="/permessi" element={<Permessi />} />
            <Route path="/sezioni" element={<Navigate to="/moduli" replace />} />
            <Route path="/moduli" element={<Moduli />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        ) : visible.length === 0 ? (
          <div className="card sun"><strong>Nessuna sezione disponibile</strong><div className="muted">Il tuo ruolo non ha sezioni abilitate. Chiedi all’Amministratore.</div></div>
        ) : (
          <Navigate to={home} replace />
        )}
      </main>
      </div>
    </>
  );
}
