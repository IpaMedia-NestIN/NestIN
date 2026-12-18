import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import qrcode from 'qrcode-generator';
import { detectDevice, deviceLabel, useInstall, type DeviceInfo } from './install';

/**
 * Guida all'installazione in comune tra NestApp (genitori) e NestIN (personale).
 * Ogni app dice il proprio nome, l'ultimo passo e la classe dei pulsanti (pbtn in NestApp, btn in NestIN).
 * Le classi CSS della guida (ios-flow, ios-key, detected, qr, other-guides…) stanno nel CSS di ogni app.
 */
export type InstallAppInfo = {
  name: string;
  /** Ultimo passo della guida: ios = iPhone/iPad. */
  lastStep: (ios: boolean) => ReactNode;
  btn: 'pbtn' | 'btn';
};
const InstallAppCtx = createContext<InstallAppInfo>({
  name: 'NestApp',
  lastStep: (ios) => <>Aprite NestApp dall’icona col pinguino{ios ? ' e rientrate con il codice famiglia: da lì arrivano anche le notifiche' : ''}.</>,
  btn: 'pbtn'
});
export const InstallAppProvider = InstallAppCtx.Provider;
const useApp = () => useContext(InstallAppCtx);


/** Icona "Condividi" di Safari (quadrato con freccia in su), per riconoscerla al volo. */
const ShareIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" aria-label="Condividi" style={{ verticalAlign: '-3px' }}>
    <path d="M12 3v12M7.5 7.5 12 3l4.5 4.5" fill="none" stroke="#1a73e8" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M8 10H6a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-9a1 1 0 0 0-1-1h-2" fill="none" stroke="#1a73e8" strokeWidth="2" strokeLinecap="round" />
  </svg>
);
/** Pulsanti di Safari disegnati come li vede il genitore. */
const Key = ({ children, label }: { children: React.ReactNode; label: string }) => (
  <span className="ios-key" role="img" aria-label={label}>{children}</span>
);
const MoreKey = () => <Key label="tre puntini">•••</Key>;
const MenuKey = () => <Key label="tre righe">☰</Key>;
const ShareKey = () => <Key label="Condividi"><ShareIcon /></Key>;
const AddKey = () => (
  <Key label="Aggiungi alla schermata Home">
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden><rect x="4" y="4" width="16" height="16" rx="4" fill="none" stroke="#1d1d1f" strokeWidth="1.8" /><path d="M12 8.5v7M8.5 12h7" stroke="#1d1d1f" strokeWidth="1.8" strokeLinecap="round" /></svg>
  </Key>
);
const Dots = () => <b aria-label="menu con tre puntini" style={{ letterSpacing: 1 }}>⋮</b>;

type GuideKey =
  | 'iphone-safari' | 'ipad-safari' | 'iphone-chrome' | 'iphone-firefox' | 'iphone-edge' | 'ios-open-safari'
  | 'android-chrome' | 'android-samsung' | 'android-firefox' | 'android-edge' | 'android-open-chrome'
  | 'desktop';

/** Le guide che il genitore può scegliere a mano ("non è il vostro telefono?"). */
const GUIDES: { key: GuideKey; label: string }[] = [
  { key: 'iphone-safari', label: 'iPhone con Safari' },
  { key: 'iphone-chrome', label: 'iPhone con Chrome' },
  { key: 'iphone-firefox', label: 'iPhone con Firefox' },
  { key: 'iphone-edge', label: 'iPhone con Edge' },
  { key: 'ipad-safari', label: 'iPad con Safari' },
  { key: 'android-chrome', label: 'Android con Chrome (menu ⋮ in alto)' },
  { key: 'android-samsung', label: 'Samsung Internet (menu ☰ in basso)' },
  { key: 'android-firefox', label: 'Android con Firefox' },
  { key: 'android-edge', label: 'Android con Edge' },
  { key: 'desktop', label: 'Computer' }
];

/** Telefono + browser → la guida giusta. */
function guideFor(d: DeviceInfo): GuideKey {
  if (d.device === 'iphone' || d.device === 'ipad') {
    if (d.browser === 'safari') return d.device === 'ipad' ? 'ipad-safari' : 'iphone-safari';
    if (d.browser === 'chrome') return 'iphone-chrome';
    if (d.browser === 'firefox') return 'iphone-firefox';
    if (d.browser === 'edge') return 'iphone-edge';
    return 'ios-open-safari';
  }
  if (d.device === 'android') {
    if (d.browser === 'chrome') return 'android-chrome';
    if (d.browser === 'samsung') return 'android-samsung';
    if (d.browser === 'firefox') return 'android-firefox';
    if (d.browser === 'edge') return 'android-edge';
    return 'android-open-chrome';
  }
  return 'desktop';
}

/** Modello del telefono da Chrome per Android (lo user agent ormai lo nasconde). Solo in memoria. */
function useDevice(): DeviceInfo {
  const [d, setD] = useState<DeviceInfo>(() => detectDevice());
  useEffect(() => {
    const uad = (navigator as Navigator & { userAgentData?: { getHighEntropyValues: (h: string[]) => Promise<{ model?: string }> } }).userAgentData;
    if (d.device !== 'android' || d.brand || !uad) return;
    uad.getHighEntropyValues(['model']).then(({ model }) => {
      if (model) setD((x) => ({ ...x, brand: detectDevice(`Android ${model}`).brand ?? model }));
    }).catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return d;
}

const LastStep = ({ ios }: { ios?: boolean }) => <li><span>{useApp().lastStep(!!ios)}</span></li>;

/**
 * Guida all'installazione su misura: riconosce telefono e browser e mostra solo i passi giusti.
 * "Non è il vostro telefono?" lascia scegliere un'altra guida (es. per aiutare l'altro genitore).
 */
export function InstallSteps({ onDone, url: urlProp }: { onDone?: () => void; /** Indirizzo da aprire in Safari/Chrome o da copiare (es. con il codice famiglia). */ url?: string }) {
  const inst = useInstall();
  const app = useApp();
  const dev = useDevice();
  const auto = guideFor(dev);
  const [pick, setPick] = useState<GuideKey | null>(null);
  const [showOther, setShowOther] = useState(false); // niente <details>: su Safari iPhone non si apriva
  const [msg, setMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const key = pick ?? auto;
  const url = urlProp ?? window.location.href.split('#')[0];

  if (inst.installed) {
    return (
      <div className="badge ok" role="status" style={{ whiteSpace: 'normal' }}>
        {inst.standalone ? `${app.name} è installata e la state usando dall’icona: tutto a posto.` : `${app.name} è installata su questo dispositivo: apritela dall’icona sulla schermata Home.`}
      </div>
    );
  }

  const install = async () => {
    const ok = await inst.prompt();
    setMsg(ok ? `Fatto! Trovate ${app.name} tra le app del dispositivo.` : 'Installazione annullata. Potete riprovare quando volete.');
    if (ok) setTimeout(() => onDone?.(), 1600);
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(url); setCopied(true); } catch { setCopied(false); }
  };
  const copyBtn = (label: string) => (
    <button className={`${app.btn} outline`} onClick={copy}>{copied ? 'Indirizzo copiato' : label}</button>
  );
  const promptBtn = key === auto && inst.canPrompt && (
    <>
      <button className={`${app.btn} primary`} onClick={install}>Installa {app.name}</button>
      <div className="small muted" style={{ textAlign: 'center' }}>Un tocco e confermate. Se non funziona:</div>
    </>
  );

  return (
    <div className="install-guide">
      {pick === null ? (
        <div className="detected">
          <span className="small muted">{dev.device === 'desktop' ? 'State usando' : 'Il vostro telefono'}</span>
          <b>{deviceLabel(dev)}</b>
        </div>
      ) : (
        <div className="detected"><span className="small muted">Guida per</span><b>{GUIDES.find((g) => g.key === key)?.label}</b></div>
      )}

      {promptBtn}

      {key === 'iphone-safari' && <IosSafariSteps safari={pick ? undefined : dev.safari} />}

      {key === 'ipad-safari' && (
        <ol className="ios-flow">
          <li><span>Toccate <ShareKey /> <b>Condividi</b> in alto a destra (se non c’è, prima <MoreKey />).</span></li>
          <li><span>Toccate <AddKey /> <b>Aggiungi alla schermata Home</b>, poi <b>Aggiungi</b>.</span></li>
          <LastStep ios />
        </ol>
      )}

      {(key === 'iphone-chrome' || key === 'iphone-firefox' || key === 'iphone-edge') && (
        <>
          <ol className="ios-flow">
            <li><span><IosShareStep browser={key === 'iphone-chrome' ? 'chrome' : key === 'iphone-firefox' ? 'firefox' : 'edge'} /></span></li>
            <li><span>Scorrete e toccate <AddKey /> <b>Aggiungi alla schermata Home</b>, poi <b>Aggiungi</b>.</span></li>
            <LastStep ios />
          </ol>
          <div className="small muted">Non trovate la voce? Copiate l’indirizzo e apritelo in Safari.</div>
          {copyBtn('Copia l’indirizzo')}
        </>
      )}

      {key === 'ios-open-safari' && (
        <>
          <div className="badge warn" style={{ whiteSpace: 'normal' }}>
            {dev.browser === 'inapp'
              ? <>Siete dentro {dev.inApp ?? 'un’app'}: da qui non si installa. Aprite la pagina in <b>Safari</b>.</>
              : <>Su iPhone {app.name} si installa da <b>Safari</b>.</>}
          </div>
          <a className={`${app.btn} primary as-btn`} href={`x-safari-${url}`}>Apri in Safari</a>
          <ol className="ios-flow">
            <li><span>Se il pulsante non funziona: toccate <MoreKey /> o l’icona della bussola e scegliete <b>Apri in Safari</b> (o <b>Apri nel browser</b>).</span></li>
            <li><span>Oppure copiate l’indirizzo e incollatelo in Safari.</span></li>
          </ol>
          {copyBtn('Copia l’indirizzo')}
        </>
      )}

      {key === 'android-chrome' && (
        <>
          <ol className="ios-flow">
            <li><span>Toccate <Key label="menu">⋮</Key> in alto a destra.</span></li>
            <li><span>Toccate <b>Aggiungi a schermata Home</b> (o <b>Installa app</b>), poi <b>Installa</b>.</span></li>
            <LastStep />
          </ol>
          <SamsungHint onPick={() => setPick('android-samsung')} />
        </>
      )}

      {key === 'android-samsung' && (
        <>
          <ol className="ios-flow">
            <li><span>Toccate il menu <Key label="menu">☰</Key> (tre lineette) in basso a destra.</span></li>
            <li><span>Toccate <b>Aggiungi pagina a</b>.</span></li>
            <li><span>Nell’elenco (Preferiti, Accesso rapido, Schermata Home…) scegliete <b>Schermata Home</b>, poi <b>Aggiungi</b>.</span></li>
            <LastStep />
          </ol>
          <div className="small muted">Non trovate <b>Aggiungi pagina a</b>? Aprite la pagina in Chrome e seguite la guida che compare lì.</div>
          <a className={`${app.btn} outline as-btn`} href={chromeIntent(url)}>Apri in Chrome</a>
        </>
      )}

      {key === 'android-firefox' && (
        <ol className="ios-flow">
          <li><span>Toccate <Key label="menu">⋮</Key> (in alto o in basso a destra).</span></li>
          <li><span>Toccate <b>Aggiungi alla schermata Home</b> (o <b>Installa</b>), poi <b>Aggiungi</b>.</span></li>
          <LastStep />
        </ol>
      )}

      {key === 'android-edge' && (
        <ol className="ios-flow">
          <li><span>Toccate <MoreKey /> in basso.</span></li>
          <li><span>Toccate <b>Aggiungi al telefono</b>, poi <b>Installa</b>.</span></li>
          <LastStep />
        </ol>
      )}

      {key === 'android-open-chrome' && (
        <>
          <div className="badge warn" style={{ whiteSpace: 'normal' }}>
            {dev.browser === 'inapp'
              ? <>Siete dentro {dev.inApp ?? 'un’app'}: da qui non si installa. Aprite la pagina in <b>Chrome</b>.</>
              : <>Con questo browser non si installa: aprite la pagina in <b>Chrome</b>.</>}
          </div>
          <a className={`${app.btn} primary as-btn`} href={chromeIntent(url)}>Apri in Chrome</a>
          <div className="small muted">Se non si apre: toccate <Dots /> in alto a destra e scegliete <b>Apri in Chrome</b> (o <b>Apri nel browser</b>), oppure copiate l’indirizzo.</div>
          {copyBtn('Copia l’indirizzo')}
        </>
      )}

      {key === 'desktop' && <DesktopQr url={url} canPrompt={key === auto && inst.canPrompt} />}

      {msg && <div className="badge ok" role="status" style={{ whiteSpace: 'normal' }}>{msg}</div>}

      <div className="other-guides">
        {!showOther && pick === null ? (
          <button type="button" className="linkish" style={{ alignSelf: 'flex-start', padding: 0 }} onClick={() => setShowOther(true)}>
            Non è il vostro telefono? Scegliete un’altra guida
          </button>
        ) : (
        <>
        <label className="small muted" htmlFor="altra-guida">Scegliete il telefono e il browser</label>
        <select id="altra-guida" className="input" aria-label="Scegli la guida" value={key} onChange={(e) => setPick(e.target.value as GuideKey)}>
          {GUIDES.map((g) => <option key={g.key} value={g.key}>{g.label}</option>)}
          {!GUIDES.some((g) => g.key === key) && <option value={key}>Il vostro telefono</option>}
        </select>
        {pick !== null && <button type="button" className="linkish" style={{ alignSelf: 'flex-start', padding: 0 }} onClick={() => { setPick(null); setShowOther(false); }}>Torna alla guida per questo telefono</button>}
        </>
        )}
      </div>
    </div>
  );
}

/**
 * iPhone/iPad con Chrome, Firefox o Edge: da iOS 16.4 anche questi browser aggiungono l'app alla Home
 * (e da lì arrivano le notifiche). Il primo passo cambia: dove si trova "Condividi".
 */
export function IosShareStep({ browser }: { browser: 'safari' | 'chrome' | 'firefox' | 'edge' | string }) {
  if (browser === 'chrome') return <>In Chrome toccate <ShareKey /> <b>Condividi</b> in alto a sinistra, accanto all’indirizzo.</>;
  if (browser === 'firefox') return <>In Firefox toccate il menu <MenuKey /> in basso a destra, poi <ShareKey /> <b>Condividi</b>.</>;
  if (browser === 'edge') return <>In Edge toccate il menu <MoreKey /> in basso, poi <ShareKey /> <b>Condividi</b>.</>;
  return <>In Safari toccate <ShareKey /> <b>Condividi</b> (se non lo vedete, prima <MoreKey /> accanto all’indirizzo).</>;
}

/** Sotto la guida di Chrome: chi ha il menu ☰ in basso usa Samsung Internet (telefoni Samsung). */
function SamsungHint({ onPick }: { onPick: () => void }) {
  return (
    <div className="small muted">
      Non vedete <Key label="menu">⋮</Key> in alto ma <Key label="menu">☰</Key> (tre lineette) in basso? State usando Samsung Internet:{' '}
      <button type="button" className="linkish" style={{ padding: 0 }} onClick={onPick}>ecco la guida giusta</button>.
    </div>
  );
}

/** Link che su Android apre la pagina direttamente in Chrome (anche da dentro Instagram/Facebook). */
const chromeIntent = (url: string) => {
  const u = new URL(url);
  return `intent://${u.host}${u.pathname}${u.search}#Intent;scheme=${u.protocol.replace(':', '')};package=com.android.chrome;S.browser_fallback_url=${encodeURIComponent(url)};end`;
};

/** Sul computer: QR code da inquadrare con il telefono (generato qui, niente servizi esterni). */
function DesktopQr({ url, canPrompt }: { url: string; canPrompt: boolean }) {
  const app = useApp();
  const svg = useMemo(() => {
    const qr = qrcode(0, 'M');
    qr.addData(url);
    qr.make();
    return qr.createSvgTag({ cellSize: 5, margin: 2, scalable: true });
  }, [url]);
  return (
    <>
      <div className="small">Per averla sul telefono inquadrate il codice con la <b>fotocamera</b> del telefono e toccate il link che compare: lì vedrete la guida giusta.</div>
      <div className="qr" role="img" aria-label={`QR code con l’indirizzo di ${app.name}`} dangerouslySetInnerHTML={{ __html: svg }} />
      <div className="small muted" style={{ textAlign: 'center', wordBreak: 'break-all' }}>{url.replace(/^https?:\/\//, '')}</div>
      {canPrompt && <div className="small muted" style={{ textAlign: 'center' }}>Potete anche installarla su questo computer con il pulsante sopra.</div>}
    </>
  );
}

/**
 * iPhone con Safari. Safari 26 (iOS 26) nasconde Condividi nel menu •••; prima stava nella barra.
 * safari = versione riconosciuta; undefined = non si sa (guida scelta a mano): passi per entrambe.
 */
function IosSafariSteps({ safari }: { safari?: number }) {
  const old = safari !== undefined && safari < 26;
  return (
    <ol className="ios-flow">
      {old ? (
        <li><span>Toccate <ShareKey /> <b>Condividi</b> nella barra in basso.</span></li>
      ) : (
        <li><span>Nella barra in basso toccate <MoreKey /> o <MenuKey /> (accanto all’indirizzo), poi <ShareKey /> <b>Condividi</b>.<br /><span className="muted">Se vedete già <ShareKey /> nella barra, toccate quello.</span></span></li>
      )}
      <li><span>Scorrete l’elenco verso il basso e toccate <AddKey /> <b>Aggiungi alla schermata Home</b>.</span></li>
      <li><span>{old ? 'Toccate' : <>Lasciate acceso <b>Apri come app web</b> e toccate</>} <b>Aggiungi</b> in alto a destra.</span></li>
      <LastStep ios />
    </ol>
  );
}

