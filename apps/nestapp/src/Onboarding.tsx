import { useEffect, useRef, useState, type ReactNode } from 'react';
import { usePref } from '@nestin/shared';
import { InstallSteps } from './InstallGuide';
import { detectDevice, useInstall } from './install';
import { PUSH_OFF_PREF, enablePush, isStandalone, permission, prefetchVapid, pushSupport } from './push';
import { lastLoginCode } from './SaveCodeCard';

/**
 * Percorso guidato a tutto schermo per i genitori sul telefono, subito dopo l'accesso (anche dal link con il codice):
 *   1. Installare NestApp. Android: un tocco su "Installa" apre la finestra di installazione del browser
 *      (beforeinstallprompt, catturato in install.ts all'avvio); se il browser non la offre, guida passo passo.
 *      iPhone/iPad: guida su misura per Safari/Chrome/Firefox/Edge; prima si copia il codice famiglia,
 *      perché l'app aggiunta alla Home ha una memoria sua e lì il codice va incollato.
 *   2. Attivare le notifiche, appena l'app risulta installata (su iPhone solo dall'icona: prima iOS non le manda).
 *   3. Permesso negato: come sbloccarlo dalle impostazioni del telefono.
 * Non si chiude toccando fuori. "Più tardi" lo rimanda (1 giorno l'installazione, 3 le notifiche).
 * Cosa è già stato fatto si capisce dal telefono stesso (app aperta dall'icona, permesso delle notifiche);
 * i rinvii valgono per questo telefono e stanno nel browser (solo date, nessun dato personale).
 * Sul computer non compare: lì resta il popup delle notifiche.
 */
const KEY = 'nestapp.percorso';
type Saved = { installLater?: number; notifyLater?: number; added?: number };
const DAY = 86400000;
const INSTALL_LATER = DAY;
const NOTIFY_LATER = 3 * DAY;

function readSaved(): Saved {
  try { return JSON.parse(localStorage.getItem(KEY) || '{}') as Saved; } catch { return {}; }
}
function writeSaved(s: Saved) {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* navigazione privata: vale solo ora */ }
}

/** Ricalcola quando il genitore torna nell'app (es. dalle impostazioni del telefono). */
function useVisibleTick() {
  const [, tick] = useState(0);
  useEffect(() => {
    const on = () => { if (document.visibilityState === 'visible') tick((n) => n + 1); };
    document.addEventListener('visibilitychange', on);
    window.addEventListener('focus', on);
    return () => { document.removeEventListener('visibilitychange', on); window.removeEventListener('focus', on); };
  }, []);
}

type Screen = 'install' | 'ios-open' | 'notify' | 'blocked' | 'done' | null;

export function Onboarding() {
  useVisibleTick();
  const inst = useInstall();
  const [saved, setSavedState] = useState<Saved>(readSaved);
  const save = (patch: Saved) => { const s = { ...readSaved(), ...patch }; writeSaved(s); setSavedState(s); };
  const [off] = usePref<boolean>(PUSH_OFF_PREF, false);
  const [finished, setFinished] = useState<'done' | 'closed' | null>(null);
  const [waited, setWaited] = useState(false);
  const [, refresh] = useState(0);
  const dev = detectDevice();
  const ios = dev.device === 'iphone' || dev.device === 'ipad';
  const phone = ios || dev.device === 'android';

  // Android: il browser può impiegare qualche secondo a offrire l'installazione; poi si passa alla guida.
  useEffect(() => { const t = setTimeout(() => setWaited(true), 4000); return () => clearTimeout(t); }, []);
  useEffect(() => { if (pushSupport() === 'ok') prefetchVapid(); }, [inst.installed]);

  if (!phone || finished === 'closed') return null;
  const now = Date.now();
  const installed = inst.installed || (!ios && !!saved.added);
  const sup = pushSupport();
  const perm = permission();

  let screen: Screen = null;
  if (finished === 'done') screen = 'done';
  else if (!installed && now - (saved.installLater ?? 0) > INSTALL_LATER) screen = ios && saved.added && !isStandalone() ? 'ios-open' : 'install';
  else if (sup === 'ok' && perm !== 'granted' && !off && (installed || !ios) && now - (saved.notifyLater ?? 0) > NOTIFY_LATER) screen = perm === 'denied' ? 'blocked' : 'notify';
  if (!screen) return null;

  const code = lastLoginCode();
  const base = window.location.href.split('#')[0];
  // Codice nella query (non solo nell'hash): l'intent che apre Chrome da un'app interna perde l'hash.
  const url = code ? `${base.split('?')[0]}?codice=${code}#/` : base;

  return (
    <div className="onb" role="dialog" aria-modal="true" aria-labelledby="onb-title">
      <ScrollArea dep={screen}>
        {screen === 'install' && (
          <InstallScreen ios={ios} canPrompt={inst.canPrompt} waiting={!ios && !inst.canPrompt && !waited && ['chrome', 'edge', 'samsung'].includes(dev.browser)}
            prompt={inst.prompt} code={code} url={url}
            onAdded={() => save({ added: Date.now() })} />
        )}
        {screen === 'ios-open' && <IosOpenScreen code={code} onBack={() => save({ added: 0 })} />}
        {screen === 'notify' && <NotifyScreen installedNow={installed && !inst.standalone && !ios} onDone={() => setFinished('done')} onFail={() => refresh((n) => n + 1)} />}
        {screen === 'blocked' && <BlockedScreen ios={ios} standalone={inst.standalone} />}
        {screen === 'done' && <DoneScreen android={installed && !ios && !inst.standalone} onClose={() => setFinished('closed')} />}
        {/* In fondo al contenuto, non fisso: una fascia fissa copriva i passi e il genitore non capiva che c'era altro sotto. */}
        {(screen === 'install' || screen === 'ios-open') && (
          <button type="button" className="linkish onb-later" onClick={() => save({ installLater: Date.now() })}>Non ci riesco ora, lo faccio più tardi</button>
        )}
        {(screen === 'notify' || screen === 'blocked') && (
          <button type="button" className="linkish onb-later" onClick={() => save({ notifyLater: Date.now() })}>Più tardi</button>
        )}
      </ScrollArea>
    </div>
  );
}

/**
 * Contenuto che scorre, con il pulsante "Scorrete per continuare" finché sotto c'è altro:
 * molti genitori non capiscono da soli che la guida prosegue più in basso.
 */
function ScrollArea({ dep, children }: { dep: unknown; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  const check = () => {
    const el = box.current;
    if (el) setMore(el.scrollHeight - el.scrollTop - el.clientHeight > 40);
  };
  useEffect(() => {
    check();
    const t = setTimeout(check, 400); // dopo font e immagini
    window.addEventListener('resize', check);
    return () => { clearTimeout(t); window.removeEventListener('resize', check); };
  });
  useEffect(() => { box.current?.scrollTo?.(0, 0); }, [dep]);
  const down = () => {
    const el = box.current;
    if (!el) return;
    const to = el.scrollTop + el.clientHeight * 0.7;
    if (typeof el.scrollTo === 'function') el.scrollTo({ top: to, behavior: 'smooth' }); else el.scrollTop = to;
  };
  return (
    <>
      <div className="onb-main" ref={box} onScroll={check}>{children}</div>
      {more && <button type="button" className="onb-more" onClick={down}>Scorrete per continuare ↓</button>}
    </>
  );
}

const Head = ({ icon, title, sub }: { icon: ReactNode; title: string; sub?: ReactNode }) => (
  <div className="onb-head">
    {icon}
    <h1 id="onb-title">{title}</h1>
    {sub && <div className="muted">{sub}</div>}
  </div>
);
const AppIcon = () => <img src="icon-192.png" alt="" width={72} height={72} className="app-icon" />;
const Big = ({ children }: { children: ReactNode }) => <div className="onb-big" aria-hidden>{children}</div>;

/** Passo 1: installare. */
function InstallScreen({ ios, canPrompt, waiting, prompt, code, url, onAdded }: {
  ios: boolean; canPrompt: boolean; waiting: boolean; prompt: () => Promise<boolean>; code: string | null; url: string; onAdded: () => void;
}) {
  const [msg, setMsg] = useState<string | null>(null);
  const [manual, setManual] = useState(false);
  const [copied, setCopied] = useState<boolean | null>(null);
  const install = async () => {
    setMsg(null);
    const ok = await prompt();
    if (ok) { onAdded(); return; } // ricordato anche per i Chrome vecchi che non sanno dire se l'app c'è già
    setMsg('Installazione annullata. Toccate di nuovo il pulsante, oppure seguite i passi qui sotto.');
    // Se accetta, il browser manda "appinstalled" e il percorso passa da solo alle notifiche.
  };
  const copy = async () => {
    if (!code) return;
    try { await navigator.clipboard.writeText(code); setCopied(true); } catch { setCopied(false); }
  };

  if (!ios && canPrompt && !manual) {
    return (
      <>
        <Head icon={<AppIcon />} title="Installate NestApp" sub="Un tocco e l’app è sul telefono, con la sua icona, come le altre. Serve anche per ricevere i promemoria dei colloqui." />
        <button className="pbtn primary onb-cta" onClick={install}>📲 Installa NestApp</button>
        <div className="small muted" style={{ textAlign: 'center' }}>Si apre una finestra del telefono: toccate <b>Installa</b>.</div>
        {msg && <div className="badge warn" role="status" style={{ whiteSpace: 'normal' }}>{msg}</div>}
        <button type="button" className="linkish" onClick={() => setManual(true)}>Non si apre niente? Fatelo a mano</button>
      </>
    );
  }
  if (waiting) {
    return (
      <>
        <Head icon={<AppIcon />} title="Installate NestApp" sub="Un attimo, preparo l’installazione…" />
        <div className="onb-spin" aria-hidden />
      </>
    );
  }
  return (
    <>
      <Head icon={<AppIcon />} title={ios ? 'Aggiungete NestApp alla Home' : 'Installate NestApp'}
        sub={ios ? 'Su iPhone è l’unico modo per ricevere i promemoria dei colloqui. Ci vuole un minuto.' : 'Così la trovate tra le app e ricevete i promemoria dei colloqui.'} />
      {ios && (
        <div className="pcard onb-code">
          <b>Prima: copiate il codice famiglia</b>
          {code ? (
            <>
              <div className="small">Dentro l’app vi verrà chiesto di nuovo: basterà toccare <b>Incolla</b>.</div>
              <div className="onb-code-val">{code}</div>
              <button className={`pbtn ${copied ? 'ok' : 'primary'}`} onClick={copy}>{copied ? '✓ Codice copiato' : 'Copia il codice'}</button>
              {copied === false && <div className="small">Non riesco a copiarlo: scrivetelo da qualche parte.</div>}
            </>
          ) : (
            <div className="small">Dentro l’app vi verrà chiesto di nuovo. Lo trovate nel messaggio della scuola (WhatsApp o email): riaprite il link di quel messaggio e qui comparirà il codice da copiare.</div>
          )}
        </div>
      )}
      <InstallSteps url={url} />
      <button className="pbtn outline" onClick={onAdded}>{ios ? 'Fatto, l’ho aggiunta alla Home' : 'Fatto, l’ho installata'}</button>
    </>
  );
}

/** iPhone nel browser dopo "Fatto": si continua dall'icona, non da qui. */
function IosOpenScreen({ code, onBack }: { code: string | null; onBack: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <>
      <Head icon={<AppIcon />} title="Ora aprite NestApp dall’icona" sub="Chiudete questa pagina e toccate l’icona col pinguino sulla schermata Home." />
      <ol className="ios-flow">
        <li><span>Toccate l’icona <b>NestApp</b> sulla Home.</span></li>
        <li><span>Toccate <b>📋 Incolla il codice copiato</b> (o scrivetelo).</span></li>
        <li><span>Toccate <b>Attiva notifiche</b>: è l’ultimo passo.</span></li>
      </ol>
      {code && <button className={`pbtn ${copied ? 'ok' : 'outline'}`} onClick={async () => { try { await navigator.clipboard.writeText(code); setCopied(true); } catch { /* niente */ } }}>{copied ? '✓ Codice copiato' : `Copia di nuovo il codice ${code}`}</button>}
      <button type="button" className="linkish" onClick={onBack}>Non l’ho ancora aggiunta: rivedi la guida</button>
    </>
  );
}

/** Passo 2: notifiche. Il permesso va chiesto dentro il tocco (iPhone lo richiede). */
function NotifyScreen({ installedNow, onDone, onFail }: { installedNow: boolean; onDone: () => void; onFail: () => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [, setOff] = usePref<boolean>(PUSH_OFF_PREF, false);
  const enable = async () => {
    setBusy(true); setErr(null);
    const e = await enablePush();
    setBusy(false);
    if (e) { setErr(e); onFail(); return; } // permesso negato: il percorso passa a come sbloccarlo
    setOff(false);
    onDone();
  };
  return (
    <>
      {installedNow && <div className="badge ok" style={{ whiteSpace: 'normal', alignSelf: 'center' }}>✓ NestApp è installata</div>}
      <Head icon={<Big>🔔</Big>} title="Attivate le notifiche" sub={<>Vi avvisiamo <b>2 giorni prima del colloquio</b>, quando la maestra conferma e se qualcosa cambia. Niente pubblicità.</>} />
      <div className="mock mock-notif" aria-hidden>
        <img src="icon-192.png" alt="" className="mock-icon" />
        <div><b>Promemoria colloquio</b><div className="small">Giovedì alle 16:30 con la maestra</div></div>
      </div>
      <button className="pbtn primary onb-cta" disabled={busy} onClick={enable}>{busy ? 'Attivo…' : 'Attiva notifiche'}</button>
      <div className="small muted" style={{ textAlign: 'center' }}>Il telefono vi chiederà il permesso: toccate <b>Consenti</b>.</div>
      {err && <div className="badge bad" role="alert" style={{ whiteSpace: 'normal' }}>{err}</div>}
    </>
  );
}

/** Permesso negato: si sblocca solo dalle impostazioni del telefono. */
function BlockedScreen({ ios, standalone }: { ios: boolean; standalone: boolean }) {
  return (
    <>
      <Head icon={<Big>🔕</Big>} title="Le notifiche sono bloccate" sub="Senza, non arrivano i promemoria dei colloqui. Si sbloccano in un attimo:" />
      <ol className="ios-flow">
        {ios ? (
          <>
            <li><span>Aprite <b>Impostazioni</b> dell’iPhone.</span></li>
            <li><span>Toccate <b>Notifiche</b>, poi <b>NestApp</b>.</span></li>
            <li><span>Attivate <b>Consenti notifiche</b> e tornate qui.</span></li>
          </>
        ) : standalone ? (
          <>
            <li><span>Tenete premuta l’icona di NestApp e toccate <b>ⓘ Info app</b> (o aprite <b>Impostazioni</b> → <b>App</b> → <b>NestApp</b>).</span></li>
            <li><span>Toccate <b>Notifiche</b> e attivatele.</span></li>
            <li><span>Tornate qui.</span></li>
          </>
        ) : (
          <>
            <li><span>Toccate l’icona a sinistra dell’indirizzo, in alto.</span></li>
            <li><span>Toccate <b>Autorizzazioni</b> (o <b>Impostazioni sito</b>) → <b>Notifiche</b> → <b>Consenti</b>.</span></li>
            <li><span>Ricaricate la pagina.</span></li>
          </>
        )}
      </ol>
      <button className="pbtn primary" onClick={() => window.location.reload()}>Ho sbloccato, controlla</button>
    </>
  );
}

function DoneScreen({ android, onClose }: { android: boolean; onClose: () => void }) {
  return (
    <>
      <Head icon={<Big>🎉</Big>} title="Tutto pronto!" sub="Riceverete un promemoria 2 giorni prima del colloquio." />
      {android && <div className="pcard small" style={{ padding: 14 }}>D’ora in poi aprite NestApp dall’<b>icona col pinguino</b> tra le app del telefono.</div>}
      <button className="pbtn primary onb-cta" onClick={onClose}>Inizia</button>
    </>
  );
}
