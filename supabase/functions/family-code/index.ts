// Codici di accesso a NestApp per le famiglie, gestiti dall'Amministratore in NestIN.
// - status: per ogni famiglia dei bambini indicati, se ha un codice, quando è stato creato e usato l'ultima volta
// - generate: crea (o rigenera) il codice della famiglia del bambino. Il codice in chiaro si vede solo ora:
//   nel database resta l'impronta SHA-256. Rigenerare invalida il codice precedente (gli accessi già fatti restano).
// Gira sui server Supabase con la chiave di servizio; ogni richiesta deve venire da un Amministratore attivo.
import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const fail = (error: string, status = 400) => reply({ error }, status);

/** 8 caratteri senza simboli ambigui (niente 0/O, 1/I/L), mostrati come XXXX-XXXX: 40 bit casuali. */
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
function newCode(): string {
  const out: string[] = [];
  while (out.length < 8) {
    for (const b of crypto.getRandomValues(new Uint8Array(16))) {
      if (b < 248 && out.length < 8) out.push(ALPHABET[b % 31]); // 248 = 31*8: niente sbilanciamenti
    }
  }
  return out.slice(0, 4).join('') + '-' + out.slice(4).join('');
}
export async function hashCode(code: string): Promise<string> {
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
  if (req.method !== 'POST') return fail('Metodo non consentito.', 405);
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  const { data: who } = await db.auth.getUser(token);
  if (!who?.user) return fail('Accesso richiesto.', 401);
  const me = await db.from('staff').select('role, active, must_change_password').eq('user_id', who.user.id).maybeSingle();
  if (me.data?.role !== 'admin' || !me.data.active) return fail('Solo un Amministratore può gestire i codici delle famiglie.', 403);
  if (me.data.must_change_password) return fail('Prima cambia la tua password provvisoria.', 403);

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return fail('Richiesta non valida.'); }

  try {
    if (body.action === 'status') {
      const ids = Array.isArray(body.kidIds) ? body.kidIds.map(Number).filter(Number.isInteger) : [];
      const kids = await db.from('kids').select('id, family_id').in('id', ids);
      if (kids.error) throw kids.error;
      const fams = [...new Set(kids.data.map((k) => k.family_id).filter((f) => f != null))];
      const codes = fams.length ? await db.from('family_codes').select('family_id, created_at, last_used_at').in('family_id', fams) : { data: [], error: null };
      if (codes.error) throw codes.error;
      const byFam = new Map(codes.data!.map((c) => [c.family_id, c]));
      return reply({
        status: kids.data.map((k) => {
          const c = k.family_id != null ? byFam.get(k.family_id) : undefined;
          return { kidId: k.id, familyId: k.family_id, createdAt: c?.created_at ?? null, lastUsedAt: c?.last_used_at ?? null };
        })
      });
    }

    if (body.action === 'generate') {
      const kidId = Number(body.kidId);
      const kid = await db.from('kids').select('id, family_id, name').eq('id', kidId).maybeSingle();
      if (kid.error) throw kid.error;
      if (!kid.data) return fail('Bambino non trovato.', 404);
      let familyId = kid.data.family_id as number | null;
      if (familyId == null) {
        // Bambino senza famiglia: la creo e lo collego, così il codice ha una "casa".
        const f = await db.from('families').insert({ payer: {} }).select('id').single();
        if (f.error) throw f.error;
        familyId = f.data.id as number;
        const u = await db.from('kids').update({ family_id: familyId }).eq('id', kidId);
        if (u.error) throw u.error;
      }
      // Riprovo in caso (rarissimo) di impronta già usata da un'altra famiglia.
      for (let i = 0; i < 5; i++) {
        const code = newCode();
        const { error } = await db.from('family_codes').upsert({
          family_id: familyId, code_hash: await hashCode(code), created_at: new Date().toISOString(), created_by: who.user.id, last_used_at: null
        }, { onConflict: 'family_id' });
        if (!error) return reply({ code, familyId });
        if (!/duplicate|unique/i.test(error.message)) throw error;
      }
      return fail('Non riesco a generare un codice, riprova.', 500);
    }

    return fail('Azione sconosciuta.');
  } catch (e) {
    return fail(`Errore: ${(e as Error).message ?? e}`, 500);
  }
})()));
