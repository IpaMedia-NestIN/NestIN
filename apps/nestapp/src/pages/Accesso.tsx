import { useEffect, useRef, useState, type FormEvent } from 'react';
import { BrandMark, PrivacyLink, signInWithCode, signOut, useCloud } from '@nestin/shared';
import { disablePush } from '../push';
import { rememberUsedCode, setLoginCode } from '../SaveCodeCard';
import { isIos, isStandalone } from '../push';
import { InstallCard } from '../InstallGuide';
import { useNavigate } from 'react-router-dom';


/** "k7mq3xpa" → "K7MQ-3XPA" mentre si scrive. */
const fmtCode = (v: string) => {
  const c = v.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  return c.length > 4 ? `${c.slice(0, 4)}-${c.slice(4)}` : c;
};

/** Codice nel link dato dalla scuola: …/nestapp/#/?codice=K7MQ-3XPA (o …/nestapp/?codice=…#/, aperto in Safari/Chrome dalla guida). */
const codeFromLink = (): string => {
  const m = window.location.hash.match(/codice=([A-Za-z0-9-]{8,9})/) ?? window.location.search.match(/codice=([A-Za-z0-9-]{8,9})/);
  return m ? fmtCode(m[1]) : '';
};

/**
 * Primo accesso del genitore: scrive il codice che gli ha dato la scuola e
 * l'app si apre sul proprio figlio. L'accesso resta salvato sul telefono.
 */
export function CodeLogin({ onGuide }: { onGuide: () => void }) {
  const cloud = useCloud();
  const [code, setCode] = useState(codeFromLink);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const tried = useRef(false);

  const go = async (c: string) => {
    setBusy(true);
    setErr(null);
    rememberUsedCode(c); // prima dell'accesso: la schermata principale può comparire prima che la funzione risponda
    const e = await signInWithCode(c);
    setBusy(false);
    if (e) { setErr(e); rememberUsedCode(null); setLoginCode(null); return; }
    setLoginCode(c);
    if (window.location.hash.includes('codice=') || window.location.search.includes('codice=')) window.history.replaceState(null, '', window.location.pathname + '#/');
  };
  // Link con il codice: entra da solo.
  useEffect(() => {
    if (!tried.current && code.replace('-', '').length === 8) { tried.current = true; void go(code); }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const submit = (e: FormEvent) => { e.preventDefault(); void go(code); };
  // iPhone, app appena aggiunta alla Home: ha una memoria sua, il codice va rimesso.
  // Prima dell'installazione il percorso guidato lo ha copiato: qui basta incollarlo.
  const canPaste = isIos() && isStandalone() && typeof navigator.clipboard?.readText === 'function';
  const paste = async () => {
    try {
      const t = await navigator.clipboard.readText();
      const m = t.toUpperCase().match(/[A-Z0-9]{4}-?[A-Z0-9]{4}/);
      if (!m) { setErr('Negli appunti non c’è un codice: scrivetelo a mano.'); return; }
      const c = fmtCode(m[0]);
      setCode(c);
      void go(c);
    } catch { setErr('Non riesco a incollare: scrivete il codice a mano.'); }
  };
  const other = cloud.role === 'other' || cloud.role === 'staff';

  return (
    <div className="phone-body" style={{ justifyContent: 'center', gap: 18 }}>
      <div style={{ display: 'flex', justifyContent: 'center' }}><BrandMark height={72} /></div>
      <div style={{ textAlign: 'center' }}>
        <h1 style={{ fontSize: 28 }}>Benvenuti in NestApp</h1>
        <div className="muted" style={{ marginTop: 6 }}>Scrivete il codice che vi ha dato la scuola: l’app si apre sul vostro bambino.</div>
      </div>
      <form onSubmit={submit} className="pcard" style={{ padding: 20, gap: 12 }}>
        <label className="label" htmlFor="codice">Codice famiglia</label>
        <input id="codice" className="input code-input" inputMode="text" autoComplete="one-time-code" autoCapitalize="characters"
          spellCheck={false} placeholder="K7MQ-3XPA" value={code} onChange={(e) => setCode(fmtCode(e.target.value))} aria-describedby="codice-aiuto" />
        {canPaste && <button type="button" className="pbtn outline" disabled={busy} onClick={paste}>📋 Incolla il codice copiato</button>}
        <div id="codice-aiuto" className="small muted">8 lettere e numeri. Lo stesso codice vale anche sul telefono dell’altro genitore.</div>
        {(err || other) && (
          <div className="badge bad" role="alert" style={{ whiteSpace: 'normal' }}>
            {err ?? 'Questo account non è di una famiglia. Esci e inserisci il codice.'}
          </div>
        )}
        <button className="pbtn primary" disabled={busy || code.replace('-', '').length !== 8}>{busy ? 'Accesso…' : 'Entra'}</button>
        {other && <button type="button" className="pbtn outline" onClick={() => { setLoginCode(null); void signOut(); }}>Esci da questo account</button>}
      </form>
      <div className="small muted" style={{ textAlign: 'center' }}>
        Non avete il codice? Chiedetelo in segreteria.
        <br />
        <button type="button" className="linkish" onClick={onGuide}>
          Come si prenota il colloquio? Guardate la guida
        </button>
        <br />
        <PrivacyLink audience="famiglie" variant="nestapp" />
      </div>
      <InstallCard />
    </div>
  );
}

/** Menu in alto a destra: esci (o torna all'accesso dalla demo). */
export function AccountMenu({ demo, onExitDemo }: { demo: boolean; onExitDemo: () => void }) {
  const [open, setOpen] = useState(false);
  const nav = useNavigate();
  const go = (to: string) => { setOpen(false); nav(to); };
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  if (demo) {
    return (
      <div className="row" style={{ gap: 6 }}>
        <button type="button" className="pbtn outline" style={{ width: 'auto', minHeight: 40, padding: '0 12px', fontSize: 14 }} aria-label="Guida" onClick={() => nav('/guida')}>?</button>
        <button type="button" className="pbtn outline" style={{ width: 'auto', minHeight: 40, padding: '0 14px', fontSize: 14 }} onClick={onExitDemo}>Accedi</button>
      </div>
    );
  }
  return (
    <div ref={box} style={{ position: 'relative' }}>
      <button type="button" className="pbtn outline" style={{ width: 'auto', minHeight: 40, padding: '0 14px', fontSize: 14 }} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        Account
      </button>
      {open && (
        <div className="pcard" role="dialog" aria-label="Account"
          style={{ position: 'absolute', right: 0, top: 'calc(100% + 8px)', zIndex: 50, width: 270, boxShadow: '0 12px 32px rgba(23,48,94,.18)' }}>
          <button type="button" className="menu-item" onClick={() => go('/impostazioni')}>🔔 App e notifiche</button>
          <button type="button" className="menu-item" onClick={() => go('/guida')}>📖 Come si prenota</button>
          <button type="button" className="menu-item" onClick={() => go('/privacy')}>🔒 Privacy</button>
          <hr style={{ border: 0, borderTop: '1px solid var(--line)', margin: '4px 0', width: '100%' }} />
          <div className="small muted">Siete collegati con il codice della scuola. Uscendo, su questo telefono servirà di nuovo il codice e non arriveranno più notifiche.</div>
          <button type="button" className="pbtn outline" onClick={async () => { await disablePush(); setLoginCode(null); await signOut(); setOpen(false); }}>Esci</button>
        </div>
      )}
    </div>
  );
}
