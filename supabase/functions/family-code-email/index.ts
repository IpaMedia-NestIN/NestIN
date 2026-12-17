// Invio del codice famiglia di NestApp per email (Brevo, API transazionale), solo Amministratore attivo.
// Il destinatario NON arriva dal browser: sono le email dei genitori salvate nella scheda dei bambini
// (kids.info.email / email2) e, se manca, l'email dell'intestatario fattura (kid_payers).
// Due modi:
// - con `code`: manda il codice appena generato dalla scheda bambino (controllo che sia quello valido);
// - senza `code`: genera un codice nuovo, manda l'email e SOLO se l'invio riesce salva il codice
//   (così un'email fallita non invalida il codice vecchio). Con `onlyIfNoCode` salta chi ha già un codice.
// Il testo lo compone NestIN (stesso messaggio di WhatsApp) con i segnaposto {{CODICE}} e {{CODICE_VISIBILE}}.
// Segreti della funzione: BREVO_API_KEY, MAIL_FROM (mittente verificato in Brevo), MAIL_FROM_NAME (facoltativo).
import { createClient } from 'npm:@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const fail = (error: string, status = 400) => reply({ error }, status);

// Uguali a functions/family-code: stesso alfabeto e stessa impronta.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
function newCode(): string {
  const out: string[] = [];
  while (out.length < 8) {
    for (const b of crypto.getRandomValues(new Uint8Array(16))) {
      if (b < 248 && out.length < 8) out.push(ALPHABET[b % 31]);
    }
  }
  return out.join('');
}
async function hashCode(code: string): Promise<string> {
  const clean = code.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('nestapp:' + clean));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('');
}

const EMAIL_RE = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[a-z]{2,}$/i;
export const validEmail = (s: unknown): s is string => typeof s === 'string' && s.length <= 254 && EMAIL_RE.test(s.trim());

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** Testo del messaggio (stile WhatsApp: *grassetto*, link nudi, a capo) → HTML semplice per l'email. */
export function toHtml(text: string): string {
  const body = text.split('\n').map((line) => {
    let h = esc(line);
    h = h.replace(/\*([^*\n]+)\*/g, '<b>$1</b>');
    h = h.replace(/https?:\/\/[^\s<]+/g, (u) => `<a href="${u}" style="color:#17305E;font-weight:bold">${u}</a>`);
    return h || '&nbsp;';
  }).join('<br>');
  return `<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;color:#17305E;font-size:15px;line-height:1.5">${body}`
    + `<p style="color:#6b7280;font-size:12px;margin-top:28px">Email automatica inviata dalla scuola con NestIN.</p></div>`;
}

async function sendBrevo(to: string[], subject: string, text: string): Promise<string | null> {
  const key = Deno.env.get('BREVO_API_KEY');
  const from = Deno.env.get('MAIL_FROM');
  if (!key || !from) return 'config';
  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': key, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      sender: { email: from, name: Deno.env.get('MAIL_FROM_NAME') || 'NestIN' },
      to: to.map((email) => ({ email })),
      subject,
      htmlContent: toHtml(text),
      textContent: text.replace(/\*([^*\n]+)\*/g, '$1')
    })
  });
  if (res.ok) return null;
  let msg = `HTTP ${res.status}`;
  try { const j = await res.json(); if (j?.message) msg = String(j.message); } catch { /* ignore */ }
  return msg;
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
  if (me.data?.role !== 'admin' || !me.data.active) return fail('Solo un Amministratore può inviare i codici delle famiglie.', 403);
  if (me.data.must_change_password) return fail('Prima cambia la tua password provvisoria.', 403);

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return fail('Richiesta non valida.'); }

  try {
    const ids = Array.isArray(body.kidIds) ? [...new Set(body.kidIds.map(Number).filter(Number.isInteger))] : [];
    const text = typeof body.text === 'string' ? body.text : '';
    const subject = (typeof body.subject === 'string' ? body.subject : '').trim().slice(0, 150) || 'Il vostro accesso a NestApp';
    if (!ids.length || ids.length > 10) return fail('Bambini non validi.');
    if (text.length > 4000 || !text.includes('{{CODICE}}')) return fail('Messaggio non valido.');

    const kids = await db.from('kids').select('id, family_id, info').in('id', ids);
    if (kids.error) throw kids.error;
    if (kids.data.length !== ids.length) return fail('Bambino non trovato.', 404);
    const fams = [...new Set(kids.data.map((k) => k.family_id))];
    // Un invio = una famiglia (fratelli insieme) oppure un solo bambino ancora senza famiglia.
    if (fams.length > 1 || (fams[0] == null && ids.length > 1)) return fail('I bambini indicati non sono della stessa famiglia.');
    let familyId = fams[0] as number | null;

    // Destinatari: email dei genitori nella scheda, altrimenti quella dell'intestatario fattura.
    const to = new Set<string>();
    for (const k of kids.data) {
      const info = (k.info ?? {}) as Record<string, unknown>;
      for (const e of [info.email, info.email2]) if (validEmail(e)) to.add(e.trim().toLowerCase());
    }
    if (!to.size) {
      const p = await db.from('kid_payers').select('payer').in('kid_id', ids);
      for (const r of p.data ?? []) { const e = (r.payer as Record<string, unknown>)?.email; if (validEmail(e)) to.add(e.trim().toLowerCase()); }
    }
    if (!to.size) return reply({ skipped: 'no_email' });
    const recipients = [...to].slice(0, 4);

    const current = familyId != null
      ? await db.from('family_codes').select('code_hash').eq('family_id', familyId).maybeSingle()
      : { data: null, error: null };
    if (current.error) throw current.error;

    const fill = (code: string) => text.replaceAll('{{CODICE_VISIBILE}}', `${code.slice(0, 4)}-${code.slice(4)}`).replaceAll('{{CODICE}}', code);

    if (typeof body.code === 'string') {
      // Codice già generato dalla scheda: deve essere quello valido adesso.
      const code = body.code.toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (code.length !== 8 || !current.data || current.data.code_hash !== await hashCode(code)) {
        return fail('Questo codice non è più quello valido: generane uno nuovo.', 409);
      }
      const err = await sendBrevo(recipients, subject, fill(code));
      if (err === 'config') return reply({ skipped: 'config' });
      if (err) return reply({ failed: err, to: recipients });
      return reply({ sent: true, to: recipients });
    }

    if (body.onlyIfNoCode === true && current.data) return reply({ skipped: 'has_code' });
    if (!Deno.env.get('BREVO_API_KEY') || !Deno.env.get('MAIL_FROM')) return reply({ skipped: 'config' });

    // Codice nuovo: prima l'email, poi il salvataggio (un invio fallito non tocca il codice vecchio).
    let code = newCode();
    let hash = await hashCode(code);
    for (let i = 0; i < 5; i++) {
      const dup = await db.from('family_codes').select('family_id').eq('code_hash', hash).maybeSingle();
      if (!dup.data) break;
      code = newCode(); hash = await hashCode(code);
    }
    const err = await sendBrevo(recipients, subject, fill(code));
    if (err) return reply({ failed: err, to: recipients });
    if (familyId == null) {
      const f = await db.from('families').insert({ payer: {} }).select('id').single();
      if (f.error) throw f.error;
      familyId = f.data.id as number;
      const u = await db.from('kids').update({ family_id: familyId }).eq('id', ids[0]);
      if (u.error) throw u.error;
    }
    const { error } = await db.from('family_codes').upsert({
      family_id: familyId, code_hash: hash, created_at: new Date().toISOString(), created_by: who.user.id, last_used_at: null
    }, { onConflict: 'family_id' });
    if (error) return reply({ failed: `Email inviata ma codice non salvato (${error.message}): rigenerate il codice di questa famiglia.`, to: recipients });
    return reply({ sent: true, to: recipients, familyId });
  } catch (e) {
    return fail(`Errore: ${(e as Error).message ?? e}`, 500);
  }
})()));
