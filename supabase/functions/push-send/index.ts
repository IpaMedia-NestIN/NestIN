// Notifiche push di NestApp ai genitori. Chiamata solo dal database (mai dal browser):
// - action "reminders" e "status": vecchie vie, non più usate dal database (dal 2026-12-07 promemoria e
//   conferma/rifiuto passano da private.notify_family → azione "family", che scrive anche la campanella di NestApp).
// - action "notice": nuova comunicazione dalla scuola (trigger su notices), alle famiglie a cui è rivolta;
//   toccandola si apre la comunicazione in NestApp (#/avvisi/<id>).
// - action "staff": un genitore ha prenotato, spostato o annullato un colloquio (book_meeting / cancel_meeting):
//   manda al personale le righe di staff_notifications appena create (ids), con link al gestionale NestIN.
// - action "family": messaggio già composto dal database (private.notify_family: la maestra ha confermato o rifiutato,
//   la scuola ha fissato, spostato o annullato, promemoria 2 giorni prima) per la famiglia del bambino kidId;
//   "link" (es. "/") è la sezione di NestApp che si apre toccando la notifica.
// - action "public-key": restituisce la chiave pubblica VAPID all'app (è pubblica per natura).
// Chiavi VAPID e segreto di chiamata stanno nella tabella push_settings (solo chiave di servizio).
// Le chiavi VAPID le genera questa funzione al primo uso: la privata non esce mai dal server.
import { createClient } from 'npm:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};
const json = (body: unknown, status = 200, withCors = false) =>
  new Response(JSON.stringify(body), { status, headers: { ...(withCors ? cors : {}), 'Content-Type': 'application/json' } });
const APP_URL = 'https://nestapp.ipamedia.it/#';
/** Solo percorsi interni dell'app ("/avvisi/12"), altrimenti la pagina iniziale. */
const safeLink = (l: unknown) => (typeof l === 'string' && /^\/[a-z0-9/_-]*$/i.test(l) ? l : '/');
const NESTIN_URL = 'https://nestin.ipamedia.it/#';
const fmtDate = (iso: string) =>
  new Date(iso + 'T12:00:00Z').toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });

interface Slot { id: number; date: string; time: string; mins: number; teacher_name: string | null; booking_kid_id: number | null; booking_status: string | null }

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
  if (req.method !== 'POST') return json({ error: 'Metodo non consentito.' }, 405);
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false, autoRefreshToken: false } });
  let body: Record<string, unknown> = {};
  try { body = await req.json(); } catch { /* vuoto */ }

  const cfg = await db.from('push_settings').select('vapid_public, vapid_private, secret').eq('id', 1).single();
  if (cfg.error) return json({ error: 'Configurazione push mancante.' }, 500);
  let { vapid_public, vapid_private } = cfg.data as Record<string, string | null>;
  if (!vapid_public || !vapid_private) {
    const k = webpush.generateVAPIDKeys();
    // Solo se nessun'altra chiamata le ha già create nel frattempo.
    await db.from('push_settings').update({ vapid_public: k.publicKey, vapid_private: k.privateKey }).eq('id', 1).is('vapid_public', null);
    const again = await db.from('push_settings').select('vapid_public, vapid_private').eq('id', 1).single();
    vapid_public = again.data!.vapid_public; vapid_private = again.data!.vapid_private;
  }
  if (body.action === 'public-key') return json({ publicKey: vapid_public }, 200, true);
  if (req.headers.get('x-push-secret') !== cfg.data.secret) return json({ error: 'Non autorizzato.' }, 401);
  // Apple (web.push.apple.com) vuole come soggetto un URL o un mailto valido: usiamo l'indirizzo dell'app.
  webpush.setVapidDetails('mailto:info@ipamedia.it', vapid_public!, vapid_private!);

  /** Manda la notifica a tutti i dispositivi dell'utente; toglie le iscrizioni scadute. */
  const sendToUser = async (userId: string, payload: Record<string, string>, url: string) => {
    const subs = await db.from('push_subscriptions').select('id, endpoint, p256dh, auth').eq('user_id', userId);
    let sent = 0;
    for (const s of subs.data ?? []) {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          JSON.stringify({ ...payload, url }), { TTL: 86400, urgency: 'normal' });
        sent++;
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) await db.from('push_subscriptions').delete().eq('id', s.id);
        else console.error('push', code, new URL(s.endpoint).host, (e as { body?: string }).body ?? '', (e as Error).message);
      }
    }
    return sent;
  };
  /** Manda la notifica a tutti i telefoni della famiglia del bambino. */
  const sendToKid = async (kidId: number, payload: Record<string, string>, link = '/') => {
    const kid = await db.from('kids').select('name, family_id').eq('id', kidId).maybeSingle();
    if (!kid.data?.family_id) return 0;
    const fam = await db.from('families').select('user_id').eq('id', kid.data.family_id).maybeSingle();
    if (!fam.data?.user_id) return 0;
    return sendToUser(fam.data.user_id, payload, APP_URL + safeLink(link));
  };
  const first = (name: string) => name.split(' ')[0];

  try {
    if (body.action === 'reminders') {
      const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });
      const target = new Date(Date.parse(today + 'T12:00:00Z') + 2 * 86400000).toISOString().slice(0, 10);
      const slots = await db.from('meeting_slots').select('id, date, time, mins, teacher_name, booking_kid_id, booking_status')
        .eq('date', target).in('booking_status', ['confermato', 'attesa']).is('reminder_sent_at', null);
      if (slots.error) throw slots.error;
      let sent = 0;
      for (const s of slots.data as Slot[]) {
        const kid = await db.from('kids').select('name').eq('id', s.booking_kid_id!).maybeSingle();
        const who = s.teacher_name ? ` con ${s.teacher_name}` : ' con la maestra';
        sent += await sendToKid(s.booking_kid_id!, {
          title: 'Promemoria colloquio',
          body: `Dopodomani, ${fmtDate(s.date)} alle ${s.time}, colloquio${who} per ${first(kid.data?.name ?? 'vostro figlio')}.`
            + (s.booking_status === 'attesa' ? ' La maestra non ha ancora confermato.' : ''),
          tag: `reminder-${s.id}`
        });
        await db.from('meeting_slots').update({ reminder_sent_at: new Date().toISOString() }).eq('id', s.id);
      }
      return json({ ok: true, date: target, slots: slots.data.length, sent });
    }

    if (body.action === 'status') {
      const s = await db.from('meeting_slots').select('id, date, time, mins, teacher_name, booking_kid_id, booking_status').eq('id', Number(body.slotId)).maybeSingle();
      if (!s.data?.booking_kid_id) return json({ ok: true, sent: 0 });
      const slot = s.data as Slot;
      const kid = await db.from('kids').select('name').eq('id', slot.booking_kid_id!).maybeSingle();
      const name = first(kid.data?.name ?? '');
      const payload = slot.booking_status === 'confermato'
        ? { title: 'Colloquio confermato', body: `${slot.teacher_name ?? 'La maestra'} ha confermato il colloquio per ${name}: ${fmtDate(slot.date)} alle ${slot.time}.` }
        : slot.booking_status === 'rifiutato'
          ? { title: 'Colloquio da spostare', body: `${slot.teacher_name ?? 'La maestra'} non può ${fmtDate(slot.date)} alle ${slot.time}. Scegliete un altro orario in NestApp.` }
          : null;
      if (!payload) return json({ ok: true, sent: 0 });
      return json({ ok: true, sent: await sendToKid(slot.booking_kid_id!, { ...payload, tag: `status-${slot.id}` }) });
    }
    if (body.action === 'family') {
      const kidId = Number(body.kidId);
      if (!Number.isFinite(kidId) || !body.title || !body.body) return json({ ok: true, sent: 0 });
      return json({ ok: true, sent: await sendToKid(kidId, {
        title: String(body.title).slice(0, 80), body: String(body.body).slice(0, 300), tag: String(body.tag ?? `family-${kidId}`)
      }, safeLink(body.link)) });
    }
    if (body.action === 'notice') {
      const n = await db.from('notices').select('id, title, body, target').eq('id', Number(body.noticeId)).maybeSingle();
      if (!n.data) return json({ ok: true, sent: 0 });
      const q = db.from('kids').select('id, family_id').not('family_id', 'is', null);
      const kids = await (n.data.target === 'Tutti' ? q : q.eq('sec', n.data.target));
      if (kids.error) throw kids.error;
      // Una notifica per famiglia, anche con più figli.
      const seen = new Set<number>();
      let sent = 0;
      for (const k of kids.data ?? []) {
        if (seen.has(k.family_id)) continue;
        seen.add(k.family_id);
        const text = String(n.data.body);
        sent += await sendToKid(k.id, { title: String(n.data.title), body: text.length > 140 ? text.slice(0, 137) + '…' : text, tag: `notice-${n.data.id}` }, `/avvisi/${n.data.id}`);
      }
      return json({ ok: true, families: seen.size, sent });
    }
    if (body.action === 'staff') {
      const ids = (Array.isArray(body.ids) ? body.ids : []).map(Number).filter(Number.isFinite).slice(0, 50);
      if (!ids.length) return json({ ok: true, sent: 0 });
      const rows = await db.from('staff_notifications').select('id, user_id, title, body, link').in('id', ids);
      if (rows.error) throw rows.error;
      let sent = 0;
      for (const r of rows.data ?? []) {
        const link = String(r.link ?? '/agenda').startsWith('/') ? String(r.link) : '/agenda';
        sent += await sendToUser(r.user_id, { title: r.title, body: r.body, tag: `staff-${r.id}`, app: 'nestin' }, NESTIN_URL + link);
      }
      return json({ ok: true, notifications: rows.data?.length ?? 0, sent });
    }
    return json({ error: 'Azione sconosciuta.' }, 400);
  } catch (e) {
    console.error('push-send', e);
    return json({ error: (e as Error).message }, 500);
  }
})()));
