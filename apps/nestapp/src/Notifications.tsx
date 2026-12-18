import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { subscribeTables, supabase, useCloud, useMeetings, usePref, type MeetingSlot } from '@nestin/shared';
import { PUSH_OFF_PREF, pushStatus, type PushStatus } from './push';

/**
 * Campanella dei genitori in NestApp: colloquio confermato o da spostare dalla maestra, fissato, spostato o
 * annullato dalla scuola, promemoria 2 giorni prima; avviso di pagamento pubblicato e promemoria di pagamento (aprono Rette).
 *
 * - Le righe le scrive solo il database (private.notify_family → tabella family_notifications), insieme alla push
 *   sul telefono: campanella e notifica del telefono dicono la stessa cosa. Le RLS mostrano a ogni famiglia solo le sue.
 * - Tempo reale (subscribeTables) e ricarica quando si torna sull'app. Niente nel browser.
 * - Le notifiche restano come storico: una conferma di un colloquio che poi la scuola ha cancellato, spostato o
 *   eliminato (anche senza avviso, es. slot rifatti) si mostra "non più valida" e non conta tra le da leggere,
 *   così chi apre l'app per la prima volta non la scambia per una prenotazione attuale.
 */
export interface FamilyNotification {
  id: number;
  kind: 'confermato' | 'rifiutato' | 'fissato' | 'spostato' | 'annullato' | 'promemoria' | 'pagamento';
  title: string;
  body: string;
  link: string;
  created_at: string;
  read_at: string | null;
  kid_id: number | null;
  slot_id: number | null;
}

/** Avvisi che parlano di un colloquio fissato: valgono solo finché quello slot è ancora del bambino. */
const MEETING_KINDS: FamilyNotification['kind'][] = ['confermato', 'fissato', 'spostato', 'promemoria'];
const isStale = (n: FamilyNotification, slots: MeetingSlot[]): boolean => {
  if (!MEETING_KINDS.includes(n.kind)) return false;
  if (n.slot_id == null) return true; // avvisi vecchi senza slot: gli slot di allora non esistono più
  const s = slots.find((x) => x.id === Number(n.slot_id));
  return !s?.booking || s.booking.kidId !== n.kid_id || s.booking.status === 'rifiutato';
};

const KIND_ICON: Record<FamilyNotification['kind'], string> = {
  confermato: '✅', rifiutato: '⚠️', fissato: '📅', spostato: '🔁', annullato: '✖️', promemoria: '⏰', pagamento: '💶'
};

function useFamilyNotifications(userId: string | undefined) {
  const [items, setItems] = useState<FamilyNotification[]>([]);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    if (!supabase || !userId) { setItems([]); return; }
    const { data, error: e } = await supabase.from('family_notifications')
      .select('id, kind, title, body, link, created_at, read_at, kid_id, slot_id')
      .order('created_at', { ascending: false }).limit(30);
    if (e) { setError('Non riesco a leggere le notifiche.'); return; }
    setError(null);
    setItems((data ?? []) as FamilyNotification[]);
  }, [userId]);
  useEffect(() => {
    if (!userId) return;
    void load();
    const off = subscribeTables('famiglia-notifiche', ['family_notifications'], () => { void load(); });
    const vis = () => { if (document.visibilityState === 'visible') void load(); };
    document.addEventListener('visibilitychange', vis);
    return () => { off(); document.removeEventListener('visibilitychange', vis); };
  }, [userId, load]);

  const markRead = async (ids: number[]) => {
    if (!supabase || !ids.length) return;
    const now = new Date().toISOString();
    setItems((xs) => xs.map((n) => (ids.includes(n.id) && !n.read_at ? { ...n, read_at: now } : n)));
    const { error: e } = await supabase.from('family_notifications').update({ read_at: now }).in('id', ids).is('read_at', null);
    if (e) { setError('Non riesco a segnare le notifiche come lette.'); void load(); }
  };
  return { items, error, markRead };
}

/** "adesso", "5 min fa", "3 ore fa", "ieri", "12 dic". */
function ago(iso: string): string {
  const d = new Date(iso);
  const min = Math.round((Date.now() - d.getTime()) / 60000);
  if (min < 1) return 'adesso';
  if (min < 60) return `${min} min fa`;
  const h = Math.round(min / 60);
  if (h < 24) return h === 1 ? '1 ora fa' : `${h} ore fa`;
  if (h < 48) return 'ieri';
  return new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short', timeZone: 'Europe/Rome' }).format(d);
}

const BellIcon = () => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M6 9a6 6 0 0 1 12 0c0 6 2.5 7.5 2.5 7.5h-17S6 15 6 9zM10 20a2 2 0 0 0 4 0" />
  </svg>
);

/** Campanella in alto, solo per le famiglie collegate con il codice (non in demo). */
export function FamilyBell() {
  const cloud = useCloud();
  const userId = cloud.role === 'family' ? cloud.userId : undefined;
  const { items, error, markRead } = useFamilyNotifications(userId);
  const meetings = useMeetings();
  const checkStale = meetings.loaded && meetings.source === 'family';
  const stale = (n: FamilyNotification) => checkStale && isStale(n, meetings.slots);
  const [open, setOpen] = useState(false);
  const [push, setPush] = useState<PushStatus | null>(null);
  const [off] = usePref<boolean>(PUSH_OFF_PREF, false);
  const box = useRef<HTMLDivElement>(null);
  const nav = useNavigate();
  const unread = items.filter((n) => !n.read_at && !stale(n));

  useEffect(() => { if (open) void pushStatus(off).then(setPush); }, [open, off]);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [open]);

  if (!userId) return null;
  const go = (n: FamilyNotification) => {
    void markRead([n.id]);
    setOpen(false);
    nav(n.link.startsWith('/') ? n.link : '/');
  };

  return (
    <div ref={box} className="fbell-wrap">
      <button type="button" className="fbell-btn" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-haspopup="dialog"
        aria-label={unread.length ? `Notifiche: ${unread.length} da leggere` : 'Notifiche'} title="Notifiche">
        <BellIcon />
        {unread.length > 0 && <span className="fbell-count" aria-hidden="true">{unread.length > 9 ? '9+' : unread.length}</span>}
      </button>
      {open && (
        <div className="fbell-panel pcard" role="dialog" aria-label="Notifiche">
          <div className="fbell-head">
            <strong>Notifiche</strong>
            {unread.length > 0 && (
              <button type="button" className="linkish" style={{ minHeight: 32 }} onClick={() => void markRead(unread.map((n) => n.id))}>Segna come lette</button>
            )}
          </div>
          {push && push !== 'on' && (
            <button type="button" className="fbell-push" onClick={() => { setOpen(false); nav('/impostazioni'); }}>
              <span aria-hidden>🔔</span>
              <span><b>Ricevete gli avvisi anche ad app chiusa</b><br /><span className="small muted">Attivate le notifiche su questo telefono.</span></span>
            </button>
          )}
          {error && <div className="badge bad" role="alert" style={{ whiteSpace: 'normal' }}>{error}</div>}
          {items.length === 0 ? (
            <div className="muted small fbell-empty">Nessuna notifica. Qui trovate le conferme dei colloqui, i cambi decisi dalla scuola, i promemoria e gli avvisi di pagamento delle rette.</div>
          ) : (
            <ul className="fbell-list">
              {items.map((n) => {
                const old = stale(n);
                const isNew = !n.read_at && !old;
                return (
                  <li key={n.id}>
                    <button type="button" className={`fbell-item${isNew ? ' unread' : ''}${old ? ' stale' : ''}`} onClick={() => go(n)}>
                      <span className="fbell-ico" aria-hidden>{KIND_ICON[n.kind] ?? '🔔'}</span>
                      <span className="fbell-text">
                        <span className="fbell-title">{n.title}{isNew && <span className="sr-only"> (da leggere)</span>}</span>
                        <span className="fbell-body">{n.body}</span>
                        {old && <span className="fbell-stale">Non più valido: questo colloquio è stato cancellato o cambiato. Quelli attuali sono in Colloqui.</span>}
                        <span className="fbell-time">{ago(n.created_at)}</span>
                      </span>
                      {isNew && <span className="fbell-dot" aria-hidden />}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
