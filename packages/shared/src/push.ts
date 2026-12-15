import { supabase } from './cloud';

/**
 * Notifiche push di NestApp (promemoria, conferma della maestra, avvisi) e di NestIN (prenotazioni dei genitori).
 *
 * Chiave pubblica VAPID (identifica il server che manda le notifiche): la dà la funzione push-send,
 * che genera le chiavi sul server al primo uso. La chiave privata non lascia mai Supabase.
 *
 * iPhone/iPad: le notifiche web funzionano solo da iOS 16.4 e solo se l'app è stata aggiunta
 * alla schermata Home (in Safari, Condividi → Aggiungi alla schermata Home) e aperta da lì.
 */
/** Preferenza sull'account (Supabase, user_prefs): il genitore ha spento le notifiche dall'app. */
export const PUSH_OFF_PREF = 'notificheSpente';

/** Tenuta solo in memoria finché l'app è aperta (nel browser non si salva niente). */
let keyCache: string | null = null;
async function vapidKey(): Promise<string | null> {
  if (keyCache) return keyCache;
  if (!supabase) return null;
  const { data, error } = await supabase.functions.invoke('push-send', { body: { action: 'public-key' } });
  if (error || !data?.publicKey) return null;
  keyCache = data.publicKey as string;
  return keyCache;
}

/** Da chiamare all'apertura: così al tocco su "Attiva" la chiave è già pronta (Safari vuole tempi brevi). */
export const prefetchVapid = () => { void vapidKey(); };

export type PushSupport =
  | 'ok'            // si può chiedere il permesso
  | 'ios-install'   // iPhone nel browser: prima va aggiunta alla schermata Home
  | 'unsupported';  // browser senza notifiche push

export const isIos = (): boolean =>
  /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const isStandalone = (): boolean =>
  window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;

export function pushSupport(): PushSupport {
  const has = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  if (isIos() && !isStandalone()) return 'ios-install';
  return has ? 'ok' : 'unsupported';
}

export const permission = (): NotificationPermission | 'unsupported' =>
  'Notification' in window ? Notification.permission : 'unsupported';

const b64ToBytes = (b64: string): Uint8Array<ArrayBuffer> => {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
};

/** Registra il service worker (serve per ricevere le notifiche e per l'installazione). */
export async function registerSw(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null;
  try { return await navigator.serviceWorker.register('./sw.js', { scope: './' }); } catch { return null; }
}

/**
 * Da chiamare dentro il tocco sul pulsante (iPhone lo richiede): chiede il permesso,
 * iscrive il telefono e salva l'iscrizione su Supabase per l'account della famiglia.
 * Restituisce un messaggio d'errore in italiano, oppure null.
 */
export async function enablePush(): Promise<string | null> {
  if (pushSupport() !== 'ok') return 'Questo browser non riceve notifiche.';
  // requestPermission subito, prima di altre attese: Safari vuole il gesto dell'utente.
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') return perm === 'denied'
    ? 'Le notifiche sono bloccate. Puoi riattivarle dalle impostazioni del telefono.'
    : 'Notifiche non attivate.';
  const reg = (await registerSw()) && (await navigator.serviceWorker.ready);
  if (!reg) return 'Non riesco ad attivare le notifiche su questo browser.';
  try {
    const sub = await subscribe(reg);
    return sub ? await saveSubscription(sub) : 'Non riesco ad attivare le notifiche adesso. Riprova tra poco.';
  } catch {
    return 'Non riesco ad attivare le notifiche su questo browser.';
  }
}

async function subscribe(reg: ServiceWorkerRegistration): Promise<PushSubscription | null> {
  const existing = await reg.pushManager.getSubscription();
  if (existing) return existing;
  const key = await vapidKey();
  if (!key) return null;
  return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(key) });
}

async function saveSubscription(sub: PushSubscription): Promise<string | null> {
  if (!supabase) return 'Collegamento non configurato.';
  const j = sub.toJSON();
  const { error } = await supabase.rpc('save_push_subscription', {
    p_endpoint: j.endpoint, p_p256dh: j.keys?.p256dh, p_auth: j.keys?.auth, p_ua: navigator.userAgent
  });
  return error ? 'Non riesco a salvare l’iscrizione alle notifiche. Riprova.' : null;
}

/** Ad ogni apertura: se il permesso c'è già, riallinea l'iscrizione (può cambiare o passare a un altro account). */
export async function syncPush(): Promise<void> {
  if (pushSupport() !== 'ok' || Notification.permission !== 'granted') return;
  const reg = await registerSw();
  if (!reg) return;
  try {
    await navigator.serviceWorker.ready;
    const sub = await subscribe(reg);
    if (sub) await saveSubscription(sub);
  } catch { /* ignore */ }
}

export type PushStatus =
  | 'on'           // attive su questo telefono
  | 'off'          // non attive (mai attivate o spente dal genitore)
  | 'blocked'      // bloccate nelle impostazioni del telefono/browser
  | 'ios-install'  // iPhone: prima va installata l'app
  | 'unsupported';

/** Stato delle notifiche su questo telefono, per mostrarlo al genitore. */
export async function pushStatus(off: boolean): Promise<PushStatus> {
  const sup = pushSupport();
  if (sup !== 'ok') return sup;
  if (Notification.permission === 'denied') return 'blocked';
  if (Notification.permission !== 'granted' || off) return 'off';
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    return sub ? 'on' : 'off';
  } catch { return 'off'; }
}

/** All'uscita dall'account: il telefono smette di ricevere le notifiche di questa famiglia. */
export async function disablePush(): Promise<void> {
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    if (sub && supabase) await supabase.from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
    await sub?.unsubscribe();
  } catch { /* ignore */ }
}

/**
 * Tocco su una notifica con l'app già aperta: il service worker manda { type: 'open-url', url }
 * e qui si passa alla pagina indicata (solo indirizzi della stessa app, cambiando l'hash del router).
 */
export function listenNotificationClicks(): void {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.addEventListener('message', (e: MessageEvent) => {
    const d = e.data as { type?: string; url?: string } | null;
    if (!d || d.type !== 'open-url' || typeof d.url !== 'string') return;
    try {
      const u = new URL(d.url, window.location.href);
      if (u.origin !== window.location.origin || u.pathname !== window.location.pathname) return;
      if (u.hash && u.hash !== window.location.hash) window.location.hash = u.hash;
    } catch { /* indirizzo non valido */ }
  });
}
