import { useEffect, useState, type FormEvent } from 'react';
import { PasswordInput } from './PasswordInput';
import { BrandMark } from './BrandMark';
import { Login } from './CloudAccount';
import { PrivacyLink } from './privacy';
import { cancelPasswordReset, changePassword, cloudConfigured, finishPasswordReset, pingCloud, signOut, useCloud } from './cloud';

/** Modalità demo (dati di esempio in memoria) scelta perché Supabase non risponde: vale solo per questa scheda. */
let demoMode = false;
export const isDemoMode = (): boolean => demoMode;
const setDemoMode = (on: boolean) => { demoMode = on; };

/**
 * Schermata di accesso mostrata all'apertura di NestIN, prima di qualsiasi pagina.
 * Se Supabase non è raggiungibile (o non configurato) si può entrare in modalità demo con dati di esempio (non salvati).
 */
export function LoginScreen({ onDemo }: { onDemo: () => void }) {
  const cloud = useCloud();
  const [leaving, setLeaving] = useState(false);
  const [reachable, setReachable] = useState<boolean | null>(null);
  useEffect(() => {
    if (cloud.role !== 'local') return;
    let alive = true;
    pingCloud().then((ok) => { if (alive) setReachable(ok); });
    return () => { alive = false; };
  }, [cloud.role]);
  const offline = !cloudConfigured || reachable === false || (!!cloud.error && cloud.role === 'local');
  /** Indirizzo con ?demo (es. …/nestin/?demo): per le presentazioni si può entrare nella demo anche con il server attivo. */
  const askDemo = typeof window !== 'undefined' && /[?&]demo(=|&|$)/.test(window.location.search);
  const enterDemo = () => { setDemoMode(true); onDemo(); };

  return (
    <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 16, background: 'var(--cream, #F8F4EC)' }}>
      <div className="card" style={{ width: 'min(400px, 100%)', gap: 18, padding: 28, boxShadow: '0 12px 32px rgba(23,48,94,.12)' }}>
        <BrandMark />
        <div>
          <h1 style={{ margin: 0, fontSize: 28 }}>NestIN</h1>
          <div className="muted">Gestionale per segreteria e insegnanti</div>
        </div>
        {cloud.role === 'loading' ? (
          <div className="muted">Collegamento in corso…</div>
        ) : cloud.role === 'family' || cloud.role === 'other' ? (
          <>
            <div className="badge warn" style={{ whiteSpace: 'normal' }}>
              {cloud.error ?? (cloud.role === 'family'
                ? 'Questo è un account famiglia: le famiglie usano l’app NestApp.'
                : 'Questo account non è abilitato a NestIN. Chiedi all’Amministratore.')}
            </div>
            <button className="btn outline" disabled={leaving} onClick={async () => { setLeaving(true); await signOut(); setLeaving(false); }}>
              Esci e accedi con un altro account
            </button>
          </>
        ) : cloudConfigured ? (
          <>
            {cloud.notice && <div className="badge warn" role="status" style={{ whiteSpace: 'normal' }}>{cloud.notice}</div>}
            <Login who="gestore" />
            <div className="small muted" style={{ textAlign: 'center' }}><PrivacyLink audience="personale" variant="nestin" /></div>
          </>
        ) : null}
        {(offline || askDemo) && cloud.role !== 'loading' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, borderTop: '1px solid var(--line)', paddingTop: 14 }}>
            <div className="muted small">
              {askDemo && !offline ? 'Demo per le presentazioni, con dati di esempio inventati: niente viene salvato.' : cloudConfigured ? 'Il server non risponde. Puoi provare la demo con dati di esempio: niente viene salvato.' : 'Collegamento al server non configurato in questa versione.'}
            </div>
            <button className="btn outline" onClick={enterDemo}>Entra in modalità demo</button>
          </div>
        )}
      </div>
    </div>
  );
}

/** Esce dalla modalità demo (torna alla schermata di accesso). */
export const leaveDemoMode = () => setDemoMode(false);

/**
 * Primo accesso con password provvisoria: prima di entrare bisogna sceglierne una propria.
 * Finché non la cambia, anche il database non lascia leggere né scrivere nulla a questo account.
 */
export function ChangePasswordScreen() {
  const cloud = useCloud();
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (pw !== pw2) { setErr('Le due password non coincidono.'); return; }
    setBusy(true);
    const r = await changePassword(pw);
    setBusy(false);
    setErr(r);
    // Se va bene, l'account si ricarica da solo (evento USER_UPDATED) e si entra nell'app.
  };
  return (
    <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 16, background: 'var(--cream, #F8F4EC)' }}>
      <form onSubmit={save} className="card" style={{ width: 'min(420px, 100%)', gap: 14, padding: 28, boxShadow: '0 12px 32px rgba(23,48,94,.12)' }}>
        <BrandMark />
        <div>
          <h1 style={{ margin: 0, fontSize: 26 }}>Scegli la tua password</h1>
          <div className="muted">
            {cloud.name ? `${cloud.name}, stai` : 'Stai'} usando una password provvisoria. Per sicurezza, prima di entrare scegline una tua:
            almeno 10 caratteri, con lettere e numeri. Non riusare password di altri siti.
          </div>
        </div>
        <PasswordInput autoComplete="new-password" placeholder="Nuova password" aria-label="Nuova password"
          value={pw} onChange={(e) => setPw(e.target.value)} required />
        <PasswordInput autoComplete="new-password" placeholder="Ripeti la nuova password" aria-label="Ripeti la nuova password"
          value={pw2} onChange={(e) => setPw2(e.target.value)} required />
        {err && <div className="badge bad" role="alert" style={{ whiteSpace: 'normal' }}>{err}</div>}
        <button className="btn primary" disabled={busy}>{busy ? 'Salvataggio…' : 'Salva e entra'}</button>
        <button type="button" className="btn ghost" onClick={() => void signOut()}>Esci</button>
      </form>
    </div>
  );
}

/**
 * Arrivo dal link "reimposta password" dell'email: si sceglie la nuova password (stesse regole del cambio
 * password provvisoria) e poi si entra. Il link si usa solo al salvataggio.
 */
export function ResetPasswordScreen() {
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (pw !== pw2) { setErr('Le due password non coincidono.'); return; }
    setBusy(true);
    const r = await finishPasswordReset(pw);
    setBusy(false);
    setErr(r);
    // Se va bene, l'app passa da sola all'accesso fatto (o alla schermata di accesso se il link non vale più).
  };
  return (
    <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 16, background: 'var(--cream, #F8F4EC)' }}>
      <form onSubmit={save} className="card" style={{ width: 'min(420px, 100%)', gap: 14, padding: 28, boxShadow: '0 12px 32px rgba(23,48,94,.12)' }}>
        <BrandMark />
        <div>
          <h1 style={{ margin: 0, fontSize: 26 }}>Nuova password</h1>
          <div className="muted">Scegli la tua nuova password: almeno 10 caratteri, con lettere e numeri. Non riusare password di altri siti.</div>
        </div>
        <PasswordInput autoComplete="new-password" placeholder="Nuova password" aria-label="Nuova password"
          value={pw} onChange={(e) => setPw(e.target.value)} required autoFocus />
        <PasswordInput autoComplete="new-password" placeholder="Ripeti la nuova password" aria-label="Ripeti la nuova password"
          value={pw2} onChange={(e) => setPw2(e.target.value)} required />
        {err && <div className="badge bad" role="alert" style={{ whiteSpace: 'normal' }}>{err}</div>}
        <button className="btn primary" disabled={busy}>{busy ? 'Salvataggio…' : 'Salva e entra'}</button>
        <button type="button" className="btn ghost" disabled={busy} onClick={() => void cancelPasswordReset()}>Annulla</button>
      </form>
    </div>
  );
}
