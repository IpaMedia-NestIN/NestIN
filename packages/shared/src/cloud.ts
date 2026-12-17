import { createClient, isAuthRetryableFetchError, type SupabaseClient } from '@supabase/supabase-js';
import { useSyncExternalStore } from 'react';

/**
 * Collegamento a Supabase (progetto "NestIN", regione eu-west-1).
 *
 * Indirizzo e chiave pubblica (publishable) arrivano dalle variabili VITE_SUPABASE_URL e
 * VITE_SUPABASE_KEY: in locale dal file .env.local (non nel repo), su GitHub Pages dalle
 * variabili del repository. Mai la chiave service_role. Chi può leggere o scrivere cosa
 * lo decidono le regole RLS nel database (vedi supabase/migrations):
 * - gestore (tabella staff): legge e scrive tutto;
 * - famiglia: legge solo i propri figli e le proprie fatture;
 * - senza login: niente. In quel caso (o se Supabase non risponde, o mancano le variabili)
 *   le app lavorano come prima, con i dati di esempio in memoria (niente salvato nel browser).
 */
const URL = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim();
const KEY = (import.meta.env.VITE_SUPABASE_KEY as string | undefined)?.trim();

export const supabase: SupabaseClient | null = (() => {
  if (!URL || !KEY) return null;
  try {
    return createClient(URL, KEY, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'nestin.auth.v1' }
    });
  } catch {
    return null;
  }
})();

/** Il collegamento è configurato (variabili presenti). */
export const cloudConfigured = !!supabase;

/**
 * - local: nessun login (o Supabase non raggiungibile) → comportamento di prima
 * - staff: gestore, legge e scrive su Supabase
 * - family: genitore, legge le proprie fatture
 * - other: login riuscito ma l'account non è né gestore né famiglia
 */
export type CloudRole = 'loading' | 'local' | 'staff' | 'family' | 'other';

/** Ruolo del personale nella scuola. */
export type StaffRole = 'admin' | 'teacher';
export const STAFF_ROLE_LABEL: Record<StaffRole, string> = { admin: 'Amministratore', teacher: 'Insegnante' };

export interface CloudState {
  role: CloudRole;
  /** Solo per il personale (role = staff) */
  staffRole?: StaffRole;
  /** Superuser (solo Loris): l'unico che accende e spegne i moduli dell'applicazione */
  superuser?: boolean;
  /** Password provvisoria ancora da cambiare: finché è true l'app mostra solo il cambio password */
  mustChangePassword?: boolean;
  name?: string;
  /** Foto profilo: percorso nel bucket privato "avatars" (<user id>/<data>.jpg), dai metadati dell'utente */
  avatar?: string;
  userId?: string;
  email?: string;
  /** Bambini della famiglia collegata (solo per role = family) */
  kidIds: number[];
  /** Messaggio se Supabase non risponde: si resta sui dati di esempio */
  error?: string;
  /** Avviso per la schermata di accesso, es. sessione chiusa da un altro dispositivo */
  notice?: string;
  /** Aperto il link "reimposta password" arrivato per email: l'app mostra solo la scelta della nuova password */
  recovery?: boolean;
}

let state: CloudState = { role: supabase ? 'loading' : 'local', kidIds: [] };
const listeners = new Set<() => void>();
const set = (s: CloudState) => { state = { ...s, recovery: recovery !== null }; listeners.forEach((l) => l()); };
/** Avviso da mostrare alla prossima schermata di accesso (si azzera al login). */
let loginNotice: string | undefined;

/**
 * Link "reimposta password" arrivato per email:
 * - { tokenHash }: link nel formato del nostro modello email (?token_hash=…&type=recovery). Il codice si usa
 *   solo quando la persona salva la nuova password, così i controlli antivirus che aprono i link non lo consumano;
 * - { session: true }: link nel formato standard di Supabase (#access_token=…&type=recovery), sessione già aperta.
 */
let recovery: { tokenHash?: string; session?: boolean } | null = null;

/** Legge dall'indirizzo un eventuale link di recupero password e lo toglie subito dalla barra (prima del router). */
async function readRecoveryLink(): Promise<void> {
  if (!supabase || typeof window === 'undefined') return;
  const url = window.location;
  const clean = () => window.history.replaceState(null, '', url.pathname);
  const q = new URLSearchParams(url.search);
  if (q.get('type') === 'recovery' && q.get('token_hash')) {
    recovery = { tokenHash: q.get('token_hash')! };
    clean();
    return;
  }
  const h = new URLSearchParams(url.hash.replace(/^#\/?/, ''));
  if (h.get('type') === 'recovery' && h.get('access_token') && h.get('refresh_token')) {
    clean();
    const { error } = await supabase.auth.setSession({ access_token: h.get('access_token')!, refresh_token: h.get('refresh_token')! });
    if (error) loginNotice = RESET_LINK_EXPIRED;
    else recovery = { session: true };
    return;
  }
  if (h.get('error_code') === 'otp_expired' || (h.get('error') && /recovery|otp|expired/i.test(h.get('error_description') ?? ''))) {
    loginNotice = RESET_LINK_EXPIRED;
    clean();
  }
}
const RESET_LINK_EXPIRED = 'Il link per reimpostare la password è scaduto o è già stato usato. Richiedine uno nuovo con “Ho dimenticato la password?”.';

async function resolve(): Promise<void> {
  if (!supabase) return set({ role: 'local', kidIds: [] });
  try {
    const { data: { session } } = await supabase.auth.getSession();
    const user = session?.user;
    if (!user) return set({ role: 'local', kidIds: [], notice: loginNotice });
    loginNotice = undefined;
    const meta = user.user_metadata as { avatar?: unknown } | undefined;
    const avatar = typeof meta?.avatar === 'string' && meta.avatar.startsWith(`${user.id}/`) ? meta.avatar : undefined;
    const base = { userId: user.id, email: user.email ?? undefined, avatar };
    const staff = await supabase.from('staff').select('role, active, name, is_superuser, must_change_password').eq('user_id', user.id).maybeSingle();
    if (staff.error) throw staff.error;
    if (staff.data && !staff.data.active) return set({ ...base, role: 'other', kidIds: [], error: 'Questo account è disattivato.' });
    if (staff.data) {
      const mustChangePassword = staff.data.must_change_password === true;
      // Con la password provvisoria il database non dà ancora dati (is_staff() è falso): niente userId,
      // così tutto ciò che si carica "per utente" riparte da capo quando la password è cambiata.
      // Prima i dati letti con la password provvisoria restavano vuoti fino al Ctrl+R.
      return set({ ...base, userId: mustChangePassword ? undefined : user.id, role: 'staff', staffRole: staff.data.role as StaffRole, superuser: staff.data.is_superuser === true, mustChangePassword, name: staff.data.name || undefined, kidIds: [] });
    }
    const kids = await supabase.from('kids').select('id');
    if (kids.error) throw kids.error;
    if (kids.data.length) return set({ ...base, role: 'family', kidIds: kids.data.map((k) => k.id as number) });
    set({ ...base, role: 'other', kidIds: [] });
  } catch {
    set({ role: 'local', kidIds: [], error: 'Supabase non risponde: riprova tra poco.' });
  }
}

if (supabase) {
  void readRecoveryLink().then(resolve, resolve);
  // Le chiamate a Supabase dentro il callback vanno rimandate (consiglio della libreria).
  supabase.auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_IN' || event === 'SIGNED_OUT' || event === 'USER_UPDATED' || event === 'PASSWORD_RECOVERY') setTimeout(() => void resolve(), 0);
  });
}

export function useCloud(): CloudState {
  return useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => state, () => state);
}

/** true se i dati vanno letti da Supabase (personale o famiglia collegati). */
export const isLive = (c: CloudState): boolean => (c.role === 'staff' && !c.mustChangePassword) || c.role === 'family';
/** Amministratore collegato: l'unico che legge e scrive fatture, listino e dati di pagamento. */
export const isAdmin = (c: CloudState): boolean => c.role === 'staff' && c.staffRole === 'admin';

/** Utente del personale come lo vede l'Amministratore. */
export interface StaffUser { user_id: string; email: string | null; username: string | null; name: string; role: StaffRole; active: boolean; is_superuser?: boolean; must_change_password?: boolean; created_at: string }
export type StaffAction =
  | { action: 'list' }
  | { action: 'check'; email?: string; username?: string; userId?: string }
  | { action: 'create'; email: string; username?: string; name: string; role: StaffRole }
  | { action: 'update'; userId: string; name?: string; username?: string; email?: string; role?: StaffRole }
  | { action: 'setActive'; userId: string; active: boolean }
  | { action: 'resetPassword'; userId: string; redirectTo?: string };

/**
 * Gestione utenti: passa dalla funzione "admin-users" sul server Supabase, che controlla che
 * chi chiama sia un Amministratore attivo e usa la chiave di servizio (mai nel browser).
 */
export async function staffAdmin(req: StaffAction): Promise<{ users?: StaffUser[]; password?: string; error?: string;
  /** resetPassword chiesto da un Amministratore non superuser: email mandata a questo indirizzo. */
  emailSent?: string;
  /** Solo per 'check': messaggio se email / nome utente sono già usati (null = libero). */
  email?: string | null; username?: string | null }> {
  return invokeAuthed('admin-users', req);
}

const SESSION_EXPIRED = 'La sessione è scaduta: accedi di nuovo.';

/**
 * Chiama una funzione del server col login attuale.
 * Se il server risponde 401 la sessione non esiste più (es. "Esci" da un'altra scheda o da un altro
 * dispositivo, o login scaduto): si prova a rinnovarla una volta e si ripete la chiamata; se non si
 * può, si chiude il login su questo dispositivo e si torna alla schermata di accesso con un avviso.
 */
async function invokeAuthed<T extends { error?: string }>(name: string, body: object): Promise<T> {
  if (!supabase) return { error: 'Collegamento a Supabase non configurato.' } as T;
  const sb = supabase;
  const call = () => sb.functions.invoke(name, { body: body as Record<string, unknown> });
  const unauthorized = (e: unknown) => (e as { context?: Response } | null)?.context?.status === 401;
  try {
    let { data, error } = await call();
    if (error && unauthorized(error)) {
      const refreshed = await sb.auth.refreshSession();
      if (refreshed.error && isAuthRetryableFetchError(refreshed.error)) return { error: italian(refreshed.error.message) } as T;
      if (!refreshed.error && refreshed.data.session) ({ data, error } = await call());
      if (refreshed.error || !refreshed.data.session || (error && unauthorized(error))) {
        await expireSession();
        return { error: SESSION_EXPIRED } as T;
      }
    }
    if (error) return { error: await fnError(error) } as T;
    return data as T;
  } catch (e) {
    return { error: italian(String(e)) } as T;
  }
}

const IDLE_LOGOUT = 'Sei uscito da NestIN dopo 30 minuti di inattività: accedi di nuovo.';
/** Uscita automatica per inattività (NestIN su PC condivisi): solo su questo dispositivo, con avviso. */
export async function signOutIdle(): Promise<void> {
  loginNotice = IDLE_LOGOUT;
  try { await supabase?.auth.signOut({ scope: 'local' }); } catch { /* ignore */ }
  await resolve();
}

/** Chiude il login solo su questo dispositivo e mostra l'avviso nella schermata di accesso. */
async function expireSession(): Promise<void> {
  loginNotice = SESSION_EXPIRED;
  try { await supabase?.auth.signOut({ scope: 'local' }); } catch { /* ignore */ }
  await resolve();
}

const italian = (msg: string): string =>
  /invalid login credentials/i.test(msg) ? 'Email o password non corrette.'
    : /fetch|network|failed to send/i.test(msg) ? 'Il server non risponde. Controlla la connessione e riprova.'
      : msg;

/**
 * Login con email (o, per il personale, nome utente) e password.
 * Il nome utente passa dalla funzione "username-login", che trova l'email lato server.
 * Restituisce un messaggio d'errore in italiano, oppure null.
 */
export async function signIn(login: string, password: string): Promise<string | null> {
  if (!supabase) return 'Collegamento a Supabase non configurato.';
  const id = login.trim();
  try {
    if (!id.includes('@')) {
      const { data, error } = await supabase.functions.invoke('username-login', { body: { username: id, password } });
      if (error) {
        const ctx = (error as { context?: Response }).context;
        try { const j = ctx ? await ctx.json() : null; if (j?.error) return j.error; } catch { /* ignore */ }
        return italian(error.message);
      }
      const s = await supabase.auth.setSession({ access_token: data.access_token, refresh_token: data.refresh_token });
      return s.error ? italian(s.error.message) : null;
    }
    const { error } = await supabase.auth.signInWithPassword({ email: id, password });
    return error ? italian(error.message) : null;
  } catch (e) {
    return italian(String(e));
  }
}

/** Esce solo su questo dispositivo: gli altri accessi dello stesso account (altre schede, telefono) restano aperti. */
export async function signOut(): Promise<void> {
  loginNotice = undefined;
  try { await supabase?.auth.signOut({ scope: 'local' }); } catch { /* ignore */ }
  await resolve();
}

/** Cambia la password dell'utente collegato (es. dopo la password provvisoria). */
/** Regola minima per le password scelte dalle persone: null se va bene. */
export function passwordRule(password: string): string | null {
  if (password.length < 10) return 'La password deve avere almeno 10 caratteri.';
  if (!/[a-zA-Z]/.test(password) || !/\d/.test(password)) return 'La password deve contenere lettere e numeri.';
  return null;
}

export async function changePassword(password: string): Promise<string | null> {
  if (!supabase) return 'Collegamento a Supabase non configurato.';
  const rule = passwordRule(password);
  if (rule) return rule;
  try {
    const { error } = await supabase.auth.updateUser({ password });
    if (error) return /different from the old/i.test(error.message) ? 'La nuova password deve essere diversa da quella di prima.' : italian(error.message);
    return null;
  } catch (e) {
    return italian(String(e));
  }
}

/**
 * "Ho dimenticato la password?": chiede a Supabase di mandare l'email con il link per sceglierne una nuova
 * (l'email parte dal server SMTP impostato in Supabase, es. Brevo). Il link riporta a questa stessa pagina.
 * Per non rivelare quali email hanno un account, la risposta è sempre la stessa: null = "se esiste, ti arriva".
 * Restituisce un errore solo se l'indirizzo non è valido, se si chiede troppe volte o se il server non risponde.
 */
export async function requestPasswordReset(email: string): Promise<string | null> {
  if (!supabase) return 'Collegamento a Supabase non configurato.';
  const addr = email.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(addr)) return 'Scrivi l’email del tuo account: il link arriva lì (il nome utente non basta).';
  try {
    const { error } = await supabase.auth.resetPasswordForEmail(addr, { redirectTo: window.location.origin + window.location.pathname });
    if (!error) return null;
    if (error.status === 429 || /rate limit|too many|security purposes/i.test(error.message)) return 'Troppe richieste ravvicinate. Riprova tra qualche minuto.';
    if (/fetch|network|failed to send request/i.test(error.message)) return italian(error.message);
    return null; // qualsiasi altro errore: stessa risposta, per non dire se l'account esiste
  } catch (e) {
    return italian(String(e));
  }
}

/**
 * Salva la nuova password scelta dal link di recupero. Prima controlla la regola (così il link non si consuma
 * per una password troppo corta), poi usa il codice del link, poi cambia la password.
 */
export async function finishPasswordReset(password: string): Promise<string | null> {
  if (!supabase || !recovery) return 'Il link per reimpostare la password non è più valido. Richiedine uno nuovo.';
  const rule = passwordRule(password);
  if (rule) return rule;
  try {
    if (recovery.tokenHash) {
      const { error } = await supabase.auth.verifyOtp({ token_hash: recovery.tokenHash, type: 'recovery' });
      if (error) {
        if (/fetch|network|failed to send request/i.test(error.message)) return italian(error.message);
        recovery = null;
        loginNotice = RESET_LINK_EXPIRED;
        await resolve();
        return RESET_LINK_EXPIRED;
      }
      recovery = { session: true };
    }
    const err = await changePassword(password);
    if (err) return err;
    recovery = null;
    loginNotice = undefined;
    await resolve();
    return null;
  } catch (e) {
    return italian(String(e));
  }
}

/** Rinuncia al recupero password: chiude l'eventuale sessione aperta dal link e torna all'accesso. */
export async function cancelPasswordReset(): Promise<void> {
  const hadSession = recovery?.session;
  recovery = null;
  if (hadSession) await signOut();
  else await resolve();
}

/** Richiama `onChange` ogni volta che cambia una delle tabelle indicate (tempo reale, con le stesse regole RLS). */
export function subscribeTables(name: string, tables: string[], onChange: () => void): () => void {
  if (!supabase) return () => {};
  const sb = supabase;
  let ch = sb.channel(`${name}-${Math.random().toString(36).slice(2)}`);
  for (const table of tables) ch = ch.on('postgres_changes', { event: '*', schema: 'public', table }, onChange);
  ch.subscribe();
  // Sul telefono l'app installata resta sospesa in background (es. si passa da WhatsApp) e il canale
  // realtime perde i cambiamenti arrivati intanto: quando l'app torna in primo piano, o torna la rete,
  // si rilegge. Così, per esempio, l'avviso di pagamento della notifica compare anche in Rette.
  let last = 0;
  const wake = () => {
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
    const now = Date.now();
    if (now - last < 1500) return; // visibilitychange e focus arrivano insieme: una sola rilettura
    last = now;
    onChange();
  };
  const hasDom = typeof window !== 'undefined' && typeof document !== 'undefined';
  if (hasDom) {
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('focus', wake);
    window.addEventListener('online', wake);
  }
  return () => {
    void sb.removeChannel(ch);
    if (hasDom) {
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('focus', wake);
      window.removeEventListener('online', wake);
    }
  };
}

/** Messaggio d'errore in italiano scritto dalla funzione nel corpo della risposta. */
async function fnError(error: { message: string }): Promise<string> {
  const ctx = (error as { context?: Response }).context;
  try { const j = ctx ? await ctx.json() : null; if (j?.error) return j.error; } catch { /* ignore */ }
  return italian(error.message);
}

/**
 * NestApp: accesso del genitore con il codice dato dalla scuola (es. "K7MQ-3XPA").
 * La funzione "family-code-login" collega il telefono alla famiglia e apre la sessione,
 * che resta salvata: il codice si scrive una volta sola. Restituisce un errore in italiano, oppure null.
 */
export async function signInWithCode(code: string): Promise<string | null> {
  if (!supabase) return 'Collegamento non configurato.';
  if (code.replace(/[^a-z0-9]/gi, '').length !== 8) return 'Il codice ha 8 caratteri, ad esempio K7MQ-3XPA.';
  try {
    const { data, error } = await supabase.functions.invoke('family-code-login', { body: { code } });
    if (error) return fnError(error);
    // La funzione restituisce un gettone monouso: la sessione si apre qui, dal telefono del genitore.
    // Così il limite di Supabase sulle verifiche vale per ogni telefono e non per tutte le famiglie insieme.
    if (data?.token_hash) {
      for (let i = 0; i < 3; i++) {
        const v = await supabase.auth.verifyOtp({ token_hash: data.token_hash, type: 'magiclink' });
        if (!v.error) return null;
        if (v.error.status !== 429 || i === 2) return v.error.status === 429 ? 'Troppi accessi in questo momento. Riprova tra un minuto.' : italian(v.error.message);
        await new Promise((r) => setTimeout(r, 2000 * (i + 1)));
      }
    }
    // Vecchia risposta (sessione già aperta dal server).
    const s = await supabase.auth.setSession({ access_token: data.access_token, refresh_token: data.refresh_token });
    return s.error ? italian(s.error.message) : null;
  } catch (e) {
    return italian(String(e));
  }
}

/** Codice NestApp di una famiglia, come lo vede l'Amministratore (il codice in chiaro solo appena generato). */
export interface FamilyCodeStatus { kidId: number; familyId: number | null; createdAt: string | null; lastUsedAt: string | null }

/** Amministratore: stato dei codici NestApp delle famiglie di questi bambini, o generazione di un codice nuovo. */
export async function familyCodes(
  req: { action: 'status'; kidIds: number[] } | { action: 'generate'; kidId: number }
): Promise<{ status?: FamilyCodeStatus[]; code?: string; error?: string }> {
  return invokeAuthed('family-code', req);
}

export interface FamilyCodeEmailResult {
  sent?: boolean;
  /** no_email: nessuna email dei genitori; has_code: la famiglia ha già un codice; config: Brevo non configurato */
  skipped?: 'no_email' | 'has_code' | 'config';
  /** Errore di Brevo (codice vecchio intatto) */
  failed?: string;
  to?: string[];
  error?: string;
}

/**
 * Amministratore: manda il codice famiglia per email (funzione "family-code-email", Brevo).
 * kidIds = una famiglia (fratelli) o un bambino; text con i segnaposto {{CODICE}} e {{CODICE_VISIBILE}}.
 * Con code manda quel codice (appena generato); senza, ne genera uno nuovo e lo salva solo se l'email parte.
 */
export async function familyCodeEmail(
  req: { kidIds: number[]; subject: string; text: string; code?: string; onlyIfNoCode?: boolean }
): Promise<FamilyCodeEmailResult> {
  return invokeAuthed('family-code-email', req);
}

/** true se il server Supabase risponde (una lettura senza login: torna vuota, ma senza errori). */
export async function pingCloud(): Promise<boolean> {
  if (!supabase) return false;
  try {
    const { error } = await supabase.from('school_settings').select('id').limit(1);
    return !error;
  } catch {
    return false;
  }
}

/* ---------- Foto profilo ---------- */

const AVATAR_BUCKET = 'avatars';
const AVATAR_SIZE = 320;

/** Ritaglia al centro un quadrato dell'immagine scelta e lo riduce a 320×320 in JPEG (circa 20-40 KB). */
export async function squareAvatar(file: File): Promise<Blob> {
  if (!file.type.startsWith('image/')) throw new Error('Scegli un file immagine (JPG, PNG o simili).');
  let img: ImageBitmap;
  try { img = await createImageBitmap(file); } catch { throw new Error('Questa immagine non si riesce ad aprire. Prova con una foto JPG o PNG.'); }
  const side = Math.min(img.width, img.height);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = AVATAR_SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Il browser non riesce a preparare la foto.');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, AVATAR_SIZE, AVATAR_SIZE);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, AVATAR_SIZE, AVATAR_SIZE);
  img.close();
  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/jpeg', 0.85));
  if (!blob) throw new Error('Il browser non riesce a preparare la foto.');
  return blob;
}

/** Cancella dalla propria cartella le foto diverse da quella da tenere. */
async function cleanAvatars(userId: string, keep?: string): Promise<void> {
  if (!supabase) return;
  const { data } = await supabase.storage.from(AVATAR_BUCKET).list(userId, { limit: 100 });
  const old = (data ?? []).map((f) => `${userId}/${f.name}`).filter((p) => p !== keep);
  if (old.length) await supabase.storage.from(AVATAR_BUCKET).remove(old);
}

/** Carica la nuova foto profilo e la collega all'account. Restituisce un messaggio d'errore oppure null. */
export async function uploadAvatar(photo: Blob): Promise<string | null> {
  if (!supabase || !state.userId) return 'Accedi per cambiare la foto profilo.';
  const userId = state.userId;
  const path = `${userId}/${Date.now()}.jpg`;
  try {
    const up = await supabase.storage.from(AVATAR_BUCKET).upload(path, photo, { contentType: 'image/jpeg', cacheControl: '3600', upsert: false });
    if (up.error) return italian(up.error.message);
    const { error } = await supabase.auth.updateUser({ data: { avatar: path } });
    if (error) {
      await supabase.storage.from(AVATAR_BUCKET).remove([path]);
      return italian(error.message);
    }
    await cleanAvatars(userId, path);
    set({ ...state, avatar: path });
    return null;
  } catch (e) {
    return italian(e instanceof Error ? e.message : String(e));
  }
}

/** Toglie la foto profilo (si torna alle iniziali). */
export async function removeAvatar(): Promise<string | null> {
  if (!supabase || !state.userId) return 'Accedi per cambiare la foto profilo.';
  try {
    const { error } = await supabase.auth.updateUser({ data: { avatar: null } });
    if (error) return italian(error.message);
    await cleanAvatars(state.userId);
    set({ ...state, avatar: undefined });
    return null;
  } catch (e) {
    return italian(e instanceof Error ? e.message : String(e));
  }
}

const avatarUrls = new Map<string, Promise<string | null>>();
/** Indirizzo temporaneo (valido un giorno) per mostrare una foto del bucket privato. */
export function avatarUrl(path: string): Promise<string | null> {
  if (!supabase) return Promise.resolve(null);
  let p = avatarUrls.get(path);
  if (!p) {
    p = supabase.storage.from(AVATAR_BUCKET).createSignedUrl(path, 60 * 60 * 24)
      .then(({ data }) => data?.signedUrl ?? null, () => null)
      .then((u) => { if (!u) avatarUrls.delete(path); return u; });
    avatarUrls.set(path, p);
  }
  return p;
}
