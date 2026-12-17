// Gestione utenti del personale (Amministratori e Insegnanti) per NestIN.
// Gira sui server Supabase: qui, e solo qui, si usa la chiave di servizio (variabile d'ambiente
// fornita da Supabase, mai nel codice dell'app). Ogni richiesta deve venire da un Amministratore attivo.
import { createClient } from 'npm:@supabase/supabase-js@2';

type Role = 'admin' | 'teacher';
const ROLES: Role[] = ['admin', 'teacher'];

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const fail = (error: string, status = 400) => reply({ error }, status);

/** Password provvisoria leggibile: 12 caratteri senza simboli ambigui. */
function tempPassword(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(bytes, (b) => chars[b % chars.length]).join('');
}

const USERNAME_RULE = 'Il nome utente va da 3 a 32 caratteri: lettere minuscole, cifre, punto, trattino o trattino basso.';
/** null = nessun nome utente, false = non valido. */
function cleanUsername(v: unknown): string | null | false {
  if (v === undefined || v === null) return null;
  const u = String(v).trim().toLowerCase();
  if (!u) return null;
  return /^[a-z0-9._-]{3,32}$/.test(u) ? u : false;
}

/**
 * Chiamate dal browser solo dalle app NestIN/NestApp (domini ipamedia.it, GitHub Pages, sviluppo locale):
 * per le altre origini il browser blocca la risposta. Le chiamate dal server (senza Origin) non cambiano.
 */
const ALLOWED_ORIGIN = /^https:\/\/([a-z0-9-]+\.)*ipamedia\.it$|^https:\/\/(ipamedia-nestin|loriscuba)\.github\.io$|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i;
function withOrigin(req: Request, res: Response): Response {
  if (!res.headers.has('Access-Control-Allow-Origin')) return res;
  const origin = req.headers.get('origin');
  const headers = new Headers(res.headers);
  if (origin && ALLOWED_ORIGIN.test(origin)) { headers.set('Access-Control-Allow-Origin', origin); headers.append('Vary', 'Origin'); }
  else headers.delete('Access-Control-Allow-Origin');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

Deno.serve(async (req) => withOrigin(req, await (async (): Promise<Response> => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return fail('Metodo non consentito.', 405);

  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false }
  });

  // Chi chiama? Deve essere un Amministratore attivo.
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  const { data: who } = await db.auth.getUser(token);
  if (!who?.user) return fail('Accesso richiesto.', 401);
  const me = await db.from('staff').select('role, active, is_superuser, must_change_password').eq('user_id', who.user.id).maybeSingle();
  if (me.data?.role !== 'admin' || !me.data.active) return fail('Solo un Amministratore può gestire gli utenti.', 403);
  if (me.data.must_change_password) return fail('Prima cambia la tua password provvisoria.', 403);

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return fail('Richiesta non valida.'); }
  const action = String(body.action ?? '');
  const userId = typeof body.userId === 'string' ? body.userId : '';

  /** Il superuser è nascosto agli altri Amministratori: compare solo nel suo elenco. */
  const iAmSuperuser = me.data?.is_superuser === true;
  const list = async () => {
    let q = db.from('staff').select('user_id, email, username, name, role, active, is_superuser, must_change_password, created_at');
    if (!iAmSuperuser) q = q.eq('is_superuser', false);
    const { data, error } = await q.order('created_at');
    if (error) throw error;
    return data;
  };
  /** Deve restare almeno un Amministratore attivo. */
  const otherActiveAdmins = async (exclude: string) => {
    const { count } = await db.from('staff').select('user_id', { count: 'exact', head: true })
      .eq('role', 'admin').eq('active', true).neq('user_id', exclude);
    return count ?? 0;
  };

  /** Il nome del superuser non va mostrato agli altri nei messaggi "già usato da...". */
  const hiddenSuperuser = (r: { is_superuser?: boolean | null }) => r.is_superuser === true && !iAmSuperuser;
  const ROLE_LABEL: Record<string, string> = { admin: 'Amministratore', teacher: 'Insegnante' };
  type Owner = { kind: 'staff'; name: string; role: string; active: boolean } | { kind: 'family' } | { kind: 'account' };
  /** Testo leggibile su chi usa già l'email o il nome utente. */
  const ownerText = (o: Owner) => o.kind === 'staff'
    ? `${o.name || 'senza nome'}, ${ROLE_LABEL[o.role] ?? o.role}, ${o.active ? 'attivo' : 'disattivato'}`
    : o.kind === 'family' ? 'un account famiglia di NestApp' : 'un account già registrato';

  /**
   * Chi usa già questa email? Si guarda prima nel personale e poi tra tutti gli account di accesso
   * (famiglie comprese), confrontando in minuscolo. exclude = l'utente in modifica.
   */
  const emailOwner = async (email: string, exclude = ''): Promise<Owner | null> => {
    const st = await db.from('staff').select('user_id, email, name, role, active, is_superuser');
    if (st.error) throw st.error;
    const hit = st.data.find((r) => (r.email ?? '').trim().toLowerCase() === email && r.user_id !== exclude);
    if (hit) return hiddenSuperuser(hit) ? { kind: 'account' } : { kind: 'staff', name: hit.name, role: hit.role, active: hit.active };
    for (let page = 1; page <= 50; page++) {
      const { data, error } = await db.auth.admin.listUsers({ page, perPage: 1000 });
      if (error) throw error;
      const u = data.users.find((x) => (x.email ?? '').trim().toLowerCase() === email && x.id !== exclude);
      if (u) {
        const fam = await db.from('families').select('id').eq('user_id', u.id).maybeSingle();
        return fam.data ? { kind: 'family' } : { kind: 'account' };
      }
      if (data.users.length < 1000) break;
    }
    return null;
  };
  const usernameOwner = async (u: string, exclude = ''): Promise<Owner | null> => {
    const { data, error } = await db.from('staff').select('user_id, name, role, active, is_superuser').eq('username', u);
    if (error) throw error;
    const hit = data.find((r) => r.user_id !== exclude);
    if (!hit) return null;
    return hiddenSuperuser(hit) ? { kind: 'account' } : { kind: 'staff', name: hit.name, role: hit.role, active: hit.active };
  };
  const emailTakenMsg = (o: Owner) => `Esiste già un utente con questa email: ${ownerText(o)}.`;
  const usernameTakenMsg = (o: Owner) => `Questo nome utente è già usato da ${ownerText(o)}.`;
  const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

  /**
   * Il superuser (Loris) non si tocca: nessun altro può cambiargli nome utente, ruolo, stato o password.
   * Lui stesso non può cambiarsi ruolo né disattivarsi. Il flag superuser non si assegna da qui (solo dal database).
   */
  if (userId && ['update', 'setActive', 'resetPassword'].includes(action)) {
    const target = await db.from('staff').select('is_superuser').eq('user_id', userId).maybeSingle();
    if (target.data?.is_superuser) {
      if (!iAmSuperuser) return fail('Il superuser può essere modificato solo da sé stesso.', 403);
      if (action === 'setActive' || body.role !== undefined) return fail('Il superuser non può essere disattivato né cambiare ruolo.', 403);
    }
  }

  try {
    switch (action) {
      case 'list':
        return reply({ users: await list() });

      // Controllo in tempo reale dal form: email e/o nome utente già usati?
      case 'check': {
        const out: { email?: string | null; username?: string | null } = {};
        if (typeof body.email === 'string') {
          const email = body.email.trim().toLowerCase();
          const o = EMAIL_RE.test(email) ? await emailOwner(email, userId) : null;
          out.email = o ? emailTakenMsg(o) : null;
        }
        if (typeof body.username === 'string') {
          const u = cleanUsername(body.username);
          const o = u ? await usernameOwner(u, userId) : null;
          out.username = u === false ? USERNAME_RULE : o ? usernameTakenMsg(o) : null;
        }
        return reply(out);
      }

      case 'create': {
        const email = String(body.email ?? '').trim().toLowerCase();
        const name = String(body.name ?? '').trim();
        const role = body.role as Role;
        if (!EMAIL_RE.test(email)) return fail("L'email non è valida.");
        if (!name) return fail('Scrivi nome e cognome.');
        if (!ROLES.includes(role)) return fail('Ruolo non valido.');
        const username = cleanUsername(body.username);
        if (username === false) return fail(USERNAME_RULE);
        if (username) { const o = await usernameOwner(username); if (o) return fail(usernameTakenMsg(o)); }
        { const o = await emailOwner(email); if (o) return fail(emailTakenMsg(o), 409); }
        const password = tempPassword();
        const created = await db.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { name } });
        if (created.error || !created.data.user) {
          return fail(/already|registered|exists/i.test(created.error?.message ?? '')
            ? 'Esiste già un account con questa email.' : `Non riesco a creare l'utente: ${created.error?.message}`);
        }
        const ins = await db.from('staff').insert({ user_id: created.data.user.id, email, username, name, role, active: true, must_change_password: true });
        if (ins.error) { await db.auth.admin.deleteUser(created.data.user.id); throw ins.error; }
        return reply({ users: await list(), password });
      }

      case 'update': {
        if (!userId) return fail('Utente mancante.');
        const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
        if (body.name !== undefined) {
          const name = String(body.name ?? '').trim();
          if (!name) return fail('Scrivi nome e cognome.');
          patch.name = name;
        }
        if (body.username !== undefined) {
          const username = cleanUsername(body.username);
          if (username === false) return fail(USERNAME_RULE);
          if (username) { const o = await usernameOwner(username, userId); if (o) return fail(usernameTakenMsg(o)); }
          patch.username = username;
        }
        if (body.role !== undefined) {
          if (!ROLES.includes(body.role as Role)) return fail('Ruolo non valido.');
          if (body.role !== 'admin' && (await otherActiveAdmins(userId)) === 0) return fail('Deve restare almeno un Amministratore attivo.');
          if (userId === who.user.id && body.role !== me.data?.role) return fail('Non puoi cambiare il tuo stesso ruolo: chiedilo a un altro Amministratore.');
          patch.role = body.role;
        }
        if (body.email !== undefined) {
          const email = String(body.email ?? '').trim().toLowerCase();
          if (!EMAIL_RE.test(email)) return fail("L'email non è valida.");
          const cur = await db.from('staff').select('email').eq('user_id', userId).maybeSingle();
          if (!cur.data) return fail('Utente non trovato.', 404);
          if (cur.data.email !== email) {
            const o = await emailOwner(email, userId);
            if (o) return fail(emailTakenMsg(o), 409);
            // Cambio diretto, già confermato: è l'Amministratore a garantire l'indirizzo.
            const upd = await db.auth.admin.updateUserById(userId, { email, email_confirm: true });
            if (upd.error) {
              return fail(/already|registered|exists/i.test(upd.error.message)
                ? 'Esiste già un account con questa email.' : `Non riesco a cambiare l'email: ${upd.error.message}`);
            }
            patch.email = email;
          }
        }
        const { error } = await db.from('staff').update(patch).eq('user_id', userId);
        if (error) throw error;
        return reply({ users: await list() });
      }

      case 'setActive': {
        if (!userId) return fail('Utente mancante.');
        const active = body.active === true;
        if (!active && userId === who.user.id) return fail('Non puoi disattivare il tuo stesso account.');
        if (!active && (await otherActiveAdmins(userId)) === 0) return fail('Deve restare almeno un Amministratore attivo.');
        // Disattivato = non può più accedere (sessioni comprese) finché non viene riattivato.
        const ban = await db.auth.admin.updateUserById(userId, { ban_duration: active ? 'none' : '876000h' });
        if (ban.error) throw ban.error;
        const { error } = await db.from('staff').update({ active, updated_at: new Date().toISOString() }).eq('user_id', userId);
        if (error) throw error;
        return reply({ users: await list() });
      }

      case 'resetPassword': {
        if (!userId) return fail('Utente mancante.');
        // Solo il superuser vede la password provvisoria (una volta, nella risposta: non si salva da nessuna parte).
        // Gli altri Amministratori non la vedono: alla persona arriva l'email per scegliersene una nuova.
        if (!iAmSuperuser) {
          const t = await db.from('staff').select('email').eq('user_id', userId).maybeSingle();
          const email = t.data?.email?.trim();
          if (!email) return fail('Questo utente non ha un’email: chiedi al superuser una password provvisoria.');
          const redirectTo = typeof body.redirectTo === 'string' && /^https:\/\//.test(body.redirectTo) ? body.redirectTo : undefined;
          const sent = await db.auth.resetPasswordForEmail(email, redirectTo ? { redirectTo } : undefined);
          if (sent.error) return fail(`Non riesco a mandare l’email: ${sent.error.message}`, 502);
          return reply({ users: await list(), emailSent: email });
        }
        const password = tempPassword();
        const { error } = await db.auth.admin.updateUserById(userId, { password });
        if (error) throw error;
        // Dopo la nuova password (il trigger sul cambio password toglie il flag): va cambiata al primo accesso.
        const flag = await db.from('staff').update({ must_change_password: true, updated_at: new Date().toISOString() }).eq('user_id', userId);
        if (flag.error) throw flag.error;
        return new Response(JSON.stringify({ users: await list(), password }), {
          status: 200, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
        });
      }

      default:
        return fail('Azione sconosciuta.');
    }
  } catch (e) {
    return fail(`Errore del server: ${e instanceof Error ? e.message : String(e)}`, 500);
  }
})()));
