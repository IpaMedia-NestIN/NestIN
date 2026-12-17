// Accesso dei genitori a NestApp con il codice dato dalla scuola (es. "K7MQ-3XPA").
// Il codice porta alla famiglia: se la famiglia non ha ancora un account lo crea (senza email reale,
// nessun messaggio viene mandato) e lo collega, poi apre una sessione. L'app la tiene salvata sul telefono,
// quindi il codice si scrive una volta sola. Lo stesso codice vale su più telefoni (mamma e papà).
// Protezioni: nel database solo l'impronta del codice; dopo 8 tentativi sbagliati in 15 minuti
// dallo stesso indirizzo si blocca; la risposta d'errore è sempre la stessa.
import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const WRONG = 'Codice non valido. Controlla di averlo scritto giusto o chiedilo alla scuola.';
const MAX_FAILS = 8;
const WINDOW_MIN = 15;

async function hashCode(code: string): Promise<string> {
  const clean = code.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('nestapp:' + clean));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('');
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
  if (req.method !== 'POST') return reply({ error: 'Metodo non consentito.' }, 405);
  let code = '';
  try { code = String((await req.json()).code ?? ''); } catch { return reply({ error: 'Richiesta non valida.' }, 400); }
  const clean = code.toUpperCase().replace(/[^A-Z0-9]/g, '');

  const url = Deno.env.get('SUPABASE_URL')!;
  const db = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false, autoRefreshToken: false } });
  // Indirizzo vero di chi chiama: cf-connecting-ip lo scrive Cloudflare (davanti a Supabase) e non si può falsificare;
  // x-forwarded-for, scritto anche dal client, solo come ripiego (ultimo valore, aggiunto dal proxy).
  const ip = (req.headers.get('cf-connecting-ip') ?? req.headers.get('x-real-ip') ?? (req.headers.get('x-forwarded-for') ?? '').split(',').pop() ?? '').trim() || 'sconosciuto';
  const since = new Date(Date.now() - WINDOW_MIN * 60000).toISOString();
  const { count } = await db.from('code_attempts').select('id', { count: 'exact', head: true }).eq('ip', ip).gte('at', since);
  if ((count ?? 0) >= MAX_FAILS) return reply({ error: `Troppi tentativi. Riprova tra ${WINDOW_MIN} minuti.` }, 429);

  const failed = async () => {
    await db.from('code_attempts').insert({ ip });
    // pulizia dei tentativi vecchi
    await db.from('code_attempts').delete().lt('at', new Date(Date.now() - 86400000).toISOString());
    return reply({ error: WRONG }, 400);
  };
  if (clean.length !== 8) return failed();

  const found = await db.from('family_codes').select('family_id').eq('code_hash', await hashCode(clean)).maybeSingle();
  if (!found.data) return failed();
  const familyId = found.data.family_id as number;

  try {
    const fam = await db.from('families').select('id, user_id').eq('id', familyId).single();
    if (fam.error) throw fam.error;
    let email: string | undefined;
    if (fam.data.user_id) {
      const u = await db.auth.admin.getUserById(fam.data.user_id);
      email = u.data.user?.email ?? undefined;
    }
    if (!email) {
      // Account tecnico della famiglia: indirizzo su un dominio riservato (.invalid), mai usato per scrivere.
      email = `famiglia-${familyId}-${crypto.randomUUID().slice(0, 8)}@nestapp.invalid`;
      const created = await db.auth.admin.createUser({ email, email_confirm: true, user_metadata: { family_id: familyId, via: 'codice' } });
      if (created.error || !created.data.user) throw created.error ?? new Error('utente non creato');
      // Collego solo se nel frattempo un altro telefono non l'ha già fatto (due genitori nello stesso istante).
      const link = await db.from('families').update({ user_id: created.data.user.id }).eq('id', familyId).is('user_id', null).select('id');
      if (link.error || !link.data?.length) {
        await db.auth.admin.deleteUser(created.data.user.id);
        if (link.error) throw link.error;
        const again = await db.from('families').select('user_id').eq('id', familyId).single();
        const u = again.data?.user_id ? await db.auth.admin.getUserById(again.data.user_id) : null;
        email = u?.data.user?.email ?? undefined;
        if (!email) throw new Error('famiglia senza account');
      }
    }
    // Sessione senza password: link "magico" generato qui, nessuna email inviata. Il gettone monouso
    // (valido pochi minuti) lo verifica il telefono del genitore: il limite di Supabase sulle verifiche
    // è per indirizzo IP, e verificando qui tutte le famiglie consumerebbero quello del server
    // (prova di carico del 9/12: oltre ~30 accessi in pochi minuti rispondeva 429).
    const gl = await db.auth.admin.generateLink({ type: 'magiclink', email });
    if (gl.error) throw gl.error;
    await db.from('family_codes').update({ last_used_at: new Date().toISOString() }).eq('family_id', familyId);
    return reply({ token_hash: gl.data.properties.hashed_token });
  } catch (e) {
    console.error('family-code-login', e);
    return reply({ error: 'Non riesco ad aprire l’accesso adesso. Riprova tra poco.' }, 500);
  }
})()));
