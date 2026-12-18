import { useEffect, useState } from 'react';
import { isIos, isStandalone } from './push';

/**
 * Installazione di NestApp o NestIN sul telefono (app web: si aggiunge alla schermata Home).
 *
 * - Già installata: l'app è aperta dall'icona (display-mode standalone), oppure Chrome su Android
 *   la trova tra le app installate (getInstalledRelatedApps, vedi related_applications nel manifest).
 * - Android/Chrome: il browser manda l'evento beforeinstallprompt; lo teniamo da parte e lo usiamo
 *   per il pulsante "Installa". Va ascoltato subito, prima che React parta (import in main.tsx).
 * - iPhone: niente pulsante, si fa a mano da Safari (Condividi → Aggiungi alla schermata Home).
 * Nel browser non si salva niente: lo stato vive solo in memoria.
 */
type BipEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> };

let deferred: BipEvent | null = null;
let justInstalled = false;
let relatedInstalled = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // niente banner automatico del browser: lo proponiamo noi al momento giusto
    deferred = e as BipEvent;
    emit();
  });
  window.addEventListener('appinstalled', () => { justInstalled = true; deferred = null; emit(); });
  const nav = navigator as Navigator & { getInstalledRelatedApps?: () => Promise<unknown[]> };
  nav.getInstalledRelatedApps?.().then((apps) => { if (apps.length) { relatedInstalled = true; emit(); } }).catch(() => {});
}

export type Platform =
  | 'ios-safari'  // iPhone/iPad in Safari: si installa da Condividi
  | 'ios-other'   // iPhone con Chrome/Firefox/altre app: meglio aprire in Safari
  | 'android'
  | 'desktop';

export function platform(): Platform {
  const d = detectDevice();
  if (d.device === 'iphone' || d.device === 'ipad') return d.browser === 'safari' ? 'ios-safari' : 'ios-other';
  return d.device === 'android' ? 'android' : 'desktop';
}

export type Device = 'iphone' | 'ipad' | 'android' | 'desktop';
export type Browser = 'safari' | 'chrome' | 'samsung' | 'firefox' | 'edge' | 'opera' | 'inapp' | 'other';

export type DeviceInfo = {
  device: Device;
  browser: Browser;
  /** Nome dell'app che ha aperto il link dentro di sé (Instagram, Facebook…), se si capisce. */
  inApp?: string;
  /** Marca del telefono Android, quando lo user agent la dice (es. Samsung). */
  brand?: string;
  /** Versione principale di Safari su iPhone/iPad (26, 18…). */
  safari?: number;
};

const IN_APPS: [RegExp, string][] = [
  [/Instagram/i, 'Instagram'], [/FBAN|FBAV|FB_IAB|FBIOS/i, 'Facebook'], [/WhatsApp/i, 'WhatsApp'],
  [/Messenger|FBMS/i, 'Messenger'], [/LinkedInApp/i, 'LinkedIn'], [/Snapchat/i, 'Snapchat'],
  [/musical_ly|TikTok|BytedanceWebview/i, 'TikTok'], [/Telegram/i, 'Telegram'], [/GSA\//, 'Google'], [/Line\//, 'LINE']
];
const BRANDS: [RegExp, string][] = [
  [/SM-|SAMSUNG|Galaxy/i, 'Samsung'], [/Pixel/i, 'Google Pixel'], [/Redmi|Xiaomi|POCO|\bMi /i, 'Xiaomi'],
  [/HUAWEI|HONOR/i, 'Huawei/Honor'], [/OnePlus/i, 'OnePlus'], [/Motorola|moto /i, 'Motorola'], [/OPPO|CPH\d/i, 'OPPO'], [/vivo/i, 'vivo']
];

/** Samsung Internet dai client hints ("Samsung Browser", prima "Samsung Internet"): di scorta se lo user agent non lo dice. */
function samsungBrand(): boolean {
  const brands = (typeof navigator !== 'undefined' && (navigator as Navigator & { userAgentData?: { brands?: { brand: string }[] } }).userAgentData?.brands) || [];
  return brands.some((b) => /Samsung ?(Browser|Internet)/i.test(b.brand));
}

/**
 * Riconosce telefono e browser dallo user agent (solo in memoria, niente salvato).
 * Serve a mostrare al genitore solo i passi giusti per il suo telefono.
 */
export function detectDevice(ua: string = navigator.userAgent): DeviceInfo {
  const iPad = /iPad/.test(ua) || (/Macintosh/.test(ua) && typeof navigator !== 'undefined' && navigator.maxTouchPoints > 1);
  const iPhone = /iPhone|iPod/.test(ua);
  const samsung = /SamsungBrowser/i.test(ua) || (ua === navigator.userAgent && samsungBrand());
  // Samsung Internet con «Versione desktop» (o tablet grandi) si presenta come "X11; Linux x86_64": è sempre un Android.
  const android = /Android/i.test(ua) || (samsung && /X11; Linux/.test(ua));
  const device: Device = iPhone ? 'iphone' : iPad ? 'ipad' : android ? 'android' : 'desktop';
  const inApp = IN_APPS.find(([re]) => re.test(ua))?.[1];
  let browser: Browser;
  if (inApp) browser = 'inapp';
  // Prima del controllo "; wv)": anche con quel segno, se c'è SamsungBrowser il menu è quello di Samsung Internet (☰ in basso).
  else if (samsung) browser = 'samsung';
  else if (android && /; wv\)/.test(ua)) browser = 'inapp';
  else if (/EdgiOS|EdgA|Edg\//.test(ua)) browser = 'edge';
  else if (/OPiOS|OPR\/|Opera/.test(ua)) browser = 'opera';
  else if (/FxiOS|Firefox/.test(ua)) browser = 'firefox';
  else if (/CriOS|Chrome\//.test(ua)) browser = 'chrome';
  else if ((iPhone || iPad || /Macintosh/.test(ua)) && /Safari\//.test(ua) && /Version\//.test(ua)) browser = 'safari';
  else browser = 'other';
  const v = ua.match(/Version\/(\d+)/);
  return {
    device, browser, inApp,
    brand: android ? BRANDS.find(([re]) => re.test(ua))?.[1] : undefined,
    safari: (iPhone || iPad) && browser === 'safari' && v ? Number(v[1]) : undefined
  };
}

const DEVICE_NAME: Record<Device, string> = { iphone: 'iPhone', ipad: 'iPad', android: 'Android', desktop: 'Computer' };
const BROWSER_NAME: Record<Browser, string> = {
  safari: 'Safari', chrome: 'Chrome', samsung: 'Samsung Internet', firefox: 'Firefox', edge: 'Edge', opera: 'Opera', inapp: 'App', other: 'Browser'
};
/** "iPhone · Safari 26", "Android Samsung · Chrome", "iPhone · dentro Instagram". */
export function deviceLabel(d: DeviceInfo): string {
  const dev = d.brand ?? DEVICE_NAME[d.device];
  const br = d.browser === 'inapp' ? (d.inApp ? `dentro ${d.inApp}` : 'dentro un’app') : `${BROWSER_NAME[d.browser]}${d.safari ? ` ${d.safari}` : ''}`;
  return `${dev} · ${br}`;
}

/**
 * Versione di Safari su iPhone (26, 18…). Da iOS 26 lo user agent riporta sempre "OS 18_6",
 * quindi si guarda "Version/xx", che invece è quella vera. null se non si capisce.
 */
export function iosSafariMajor(): number | null {
  const m = navigator.userAgent.match(/Version\/(\d+)/);
  return m ? Number(m[1]) : null;
}

/** iPhone nel browser (non dall'icona): le barre di Safari coprono il fondo della pagina. */
export const iosInBrowser = (): boolean => isIos() && !isStandalone();

export type InstallState = {
  /** Aperta dall'icona sulla schermata Home. */
  standalone: boolean;
  /** Installata (aperta da lì, appena installata o trovata da Chrome tra le app). */
  installed: boolean;
  /** true se il browser offre il pulsante "Installa" (Android/Chrome, Edge). */
  canPrompt: boolean;
  platform: Platform;
  /** Mostra la finestra del browser per installare. Restituisce true se il genitore ha accettato. */
  prompt: () => Promise<boolean>;
};

export function useInstall(): InstallState {
  const [, tick] = useState(0);
  useEffect(() => {
    const l = () => tick((n) => n + 1);
    listeners.add(l);
    const mq = window.matchMedia?.('(display-mode: standalone)');
    mq?.addEventListener?.('change', l);
    return () => { listeners.delete(l); mq?.removeEventListener?.('change', l); };
  }, []);
  const standalone = isStandalone();
  return {
    standalone,
    installed: standalone || justInstalled || relatedInstalled,
    canPrompt: !!deferred,
    platform: platform(),
    prompt: async () => {
      if (!deferred) return false;
      const ev = deferred;
      deferred = null;
      emit();
      await ev.prompt();
      const { outcome } = await ev.userChoice;
      return outcome === 'accepted';
    }
  };
}

/** Apre la guida all'installazione da qualunque punto dell'app. */
export const openInstallGuide = () => window.dispatchEvent(new Event('app:install'));
