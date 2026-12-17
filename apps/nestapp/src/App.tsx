import { useEffect, useState } from 'react';
import { NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { BrandMark, PrivacyGateScreen, usePrivacyGate, DEMO_NESTAPP_VISIBLE, nestappModuleKey, SECTIONS, classOfKid, cloudConfigured, firstName, loadVisibility, readPref, subscribeTables, supabase, useClasses, useClassesCloud, useCloud, useSchoolSectionsSync } from '@nestin/shared';
import { useStore } from './store';
import { Oggi } from './pages/Oggi';
import { Assenza } from './pages/Assenza';
import { Menu } from './pages/Menu';
import { Avvisi } from './pages/Avvisi';
import { AvvisoDettaglio } from './pages/AvvisoDettaglio';
import { Rette } from './pages/Rette';
import { Colloqui } from './pages/Colloqui';
import { CodeLogin, AccountMenu } from './pages/Accesso';
import { NotifyPrompt } from './NotifyPrompt';
import { Onboarding } from './Onboarding';
import { SaveCodeCard, codeInLink } from './SaveCodeCard';
import { PUSH_OFF_PREF, syncPush } from './push';
import { InstallSheet } from './InstallGuide';
import { Guida } from './pages/Guida';
import { Impostazioni } from './pages/Impostazioni';
import { FamilyBell } from './Notifications';
import { Privacy } from './pages/Privacy';

/**
 * Sezioni dell'app genitori. Quali si vedono lo decide l'Amministratore in NestIN (pagina Moduli,
 * tabella section_visibility su Supabase); il database applica la stessa scelta ai dati.
 * Alla partenza è visibile solo "Colloqui".
 */
const SECTIONS_APP = [
  { key: 'colloqui', to: '/', label: 'Colloqui', element: <Colloqui />, module: 'colloqui' },
  { key: 'oggi', to: '/oggi', label: 'Oggi', element: <Oggi />, module: 'diario' },
  { key: 'menu', to: '/menu', label: 'Menù', element: <Menu />, module: 'pasti' },
  { key: 'avvisi', to: '/avvisi', label: 'Avvisi', element: <Avvisi />, module: 'comunicazioni' },
  { key: 'rette', to: '/rette', label: 'Rette', element: <Rette />, module: 'rette' }
];

/** Sezioni nascoste dall'Amministratore (in demo: tutte tranne Colloqui). */
function useHidden(): Set<string> {
  const cloud = useCloud();
  const demoHidden = new Set(Object.entries(DEMO_NESTAPP_VISIBLE).filter(([, v]) => !v).map(([k]) => k));
  const [hidden, setHidden] = useState<Set<string>>(demoHidden);
  useEffect(() => {
    if (cloud.role !== 'family' || !supabase) { setHidden(demoHidden); return; }
    let alive = true;
    const load = async () => {
      const v = await loadVisibility();
      if (alive && v) setHidden(new Set(Object.entries({ ...DEMO_NESTAPP_VISIBLE, ...v.nestapp }).filter(([, on]) => !on).map(([k]) => k)));
    };
    void load();
    const stop = subscribeTables('visibility', ['section_visibility'], () => void load());
    return () => { alive = false; stop(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cloud.role, cloud.userId]);
  return hidden;
}

/** Moduli spenti dal superuser (del gestionale o della singola sezione di NestApp): spariscono anche qui. */
function useModulesOff(): Set<string> {
  const cloud = useCloud();
  const [off, setOff] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (cloud.role !== 'family' || !supabase) { setOff(new Set()); return; }
    let alive = true;
    const load = async () => {
      const { data } = await supabase!.from('app_modules').select('key, enabled');
      if (alive && data) setOff(new Set(data.filter((m) => !m.enabled).map((m) => m.key as string)));
    };
    void load();
    const stop = subscribeTables('modules', ['app_modules'], () => void load());
    return () => { alive = false; stop(); };
  }, [cloud.role, cloud.userId]);
  return off;
}
const HIDDEN_SUBPAGES = [
  { to: '/assenza', element: <Assenza />, parent: '/oggi' },
  { to: '/avvisi/:id', element: <AvvisoDettaglio />, parent: '/avvisi' }
];

export function App() {
  const cloud = useCloud();
  useClassesCloud();
  useSchoolSectionsSync(cloud.role === 'family' ? cloud.userId : null);
  const [demo, setDemo] = useState(false); // demo: solo in memoria, ricaricando si torna all'accesso
  const family = cloud.role === 'family';
  // Guida alla prenotazione dalla schermata di accesso; il link …/nestapp/#/guida (nel messaggio WhatsApp) la apre subito.
  const [guide, setGuide] = useState(() => window.location.hash.startsWith('#/guida'));
  // Link con il codice aperto quando si era già entrati: il codice serve comunque (da copiare prima di installare su iPhone).
  useEffect(() => {
    if (!family) return;
    if (!codeInLink()) return; // il codice è già stato preso all'avvio (SaveCodeCard.tsx)
    window.history.replaceState(null, '', window.location.pathname + '#/');
  }, [family]);
  // Riallinea l'iscrizione alle notifiche, se il genitore non le ha spente dall'app.
  useEffect(() => {
    if (!family) return;
    let alive = true;
    void readPref(cloud.userId, PUSH_OFF_PREF, false).then((off) => { if (alive && !off) void syncPush(); });
    return () => { alive = false; };
  }, [family, cloud.userId]);

  // Con il collegamento attivo, il genitore entra solo con il codice della scuola (o guarda la demo).
  if (cloudConfigured && cloud.role === 'loading') return <Shell><div className="phone-body"><div className="muted" style={{ margin: 'auto' }}>Caricamento…</div></div></Shell>;
  if (cloudConfigured && !family && !demo) {
    if (guide) {
      return (
        <Shell>
          <div className="phone-body guide">
            <Guida backLabel="Torna all’accesso" onBack={() => { if (window.location.hash.startsWith('#/guida')) window.history.replaceState(null, '', window.location.pathname + '#/'); setGuide(false); }} onDemo={() => { setGuide(false); setDemo(true); }} />
          </div>
        </Shell>
      );
    }
    return <Shell><CodeLogin onGuide={() => setGuide(true)} /></Shell>;
  }
  return <Main demo={!family} onExitDemo={() => setDemo(false)} />;
}

function Shell({ children }: { children: React.ReactNode }) {
  return <div className="stage"><div className="phone">{children}<InstallSheet /></div></div>;
}

function GuidaRoute() {
  const nav = useNavigate();
  const loc = useLocation();
  return <Guida onBack={() => (loc.key === 'default' ? nav('/') : nav(-1))} />;
}

function Main({ demo, onExitDemo }: { demo: boolean; onExitDemo: () => void }) {
  const { child, kids, selectChild, newInvoices, unseenPayKids } = useStore();
  const cls = useClasses();
  const myClass = classOfKid(cls, child.id);
  const off = useModulesOff();
  const hidden = useHidden();
  const shown = SECTIONS_APP.filter((s) => !hidden.has(s.key) && !off.has(s.module) && !off.has(nestappModuleKey(s.key)));
  const tabs = shown;
  const visibleTo = new Set(tabs.map((t) => t.to));
  /** Informativa privacy per le famiglie: va confermata dopo ogni nuova versione pubblicata. */
  const privacy = usePrivacyGate('famiglie', !demo);
  if (privacy.need && privacy.notice) {
    return <Shell><div className="phone-body"><PrivacyGateScreen variant="nestapp" notice={privacy.notice} onAck={privacy.ack} /></div></Shell>;
  }
  return (
    <Shell>
      <header className="phone-head" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <BrandMark height={48} />
        <div className="head-actions">
          {!demo && <FamilyBell />}
          <AccountMenu demo={demo} onExitDemo={onExitDemo} />
        </div>
      </header>
      <div className="phone-hero">
        <h1>Ciao, famiglia di {firstName(child.name)}</h1>
        <div className="row wrap" style={{ gap: 8 }}>
          <span className={`badge ${child.sec}`}>{myClass ? `Classe ${myClass.name}` : `Sezione ${SECTIONS[child.sec].name}`}</span>
          {demo && <span style={{ fontSize: 14, color: '#d5ddec' }}>Demo con dati di esempio</span>}
        </div>
        {kids.length > 1 && (
          <div className="kid-switch" role="radiogroup" aria-label="Scegli il bambino">
            <span className="kid-switch-label">Stai vedendo</span>
            <div className="kid-switch-opts">
              {kids.map((k) => {
                const on = k.id === child.id;
                return (
                  <button key={k.id} type="button" role="radio" aria-checked={on} className={`kid-opt${on ? ' on' : ''}`} onClick={() => selectChild(k.id)}>
                    {on && <span aria-hidden="true">✓ </span>}{firstName(k.name)}
                    {!on && unseenPayKids.includes(k.id) && visibleTo.has('/rette') && <span className="kid-dot" aria-label="Avviso di pagamento da vedere" />}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
      <div className="phone-body">
        {!demo && <SaveCodeCard />}
        <Routes>
          {shown.length === 0 && <Route path="*" element={<div className="muted" style={{ margin: 'auto' }}>Al momento non ci sono sezioni attive.</div>} />}
          {shown.map((s) => <Route key={s.to} path={s.to} element={s.element} />)}
          <Route path="/guida" element={<GuidaRoute />} />
          <Route path="/impostazioni" element={<Impostazioni />} />
          <Route path="/privacy" element={<Privacy />} />
          {HIDDEN_SUBPAGES.filter((p) => visibleTo.has(p.parent)).map((p) => <Route key={p.to} path={p.to} element={p.element} />)}
          {shown.length > 0 && <Route path="*" element={<Navigate to={shown[0].to} replace />} />}
        </Routes>
      </div>
      {tabs.length > 1 && (
        <nav className="tabs" aria-label="Sezioni app" style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}>
          {tabs.map((t) => (
            <NavLink key={t.to} to={t.to} end={t.to === '/'} className={({ isActive }) => (isActive ? 'active' : '')}>
              {t.label}
              {t.to === '/rette' && (unseenPayKids.length > 0 || newInvoices.length > 0) && (
                <span className="tab-dot" aria-label={unseenPayKids.length ? 'Avviso di pagamento da vedere' : 'Nuova fattura'} />
              )}
            </NavLink>
          ))}
        </nav>
      )}
      {!demo && <NotifyPrompt />}
      {/* Telefono: percorso guidato a tutto schermo, installare e poi attivare le notifiche. */}
      {!demo && <Onboarding />}
    </Shell>
  );
}
