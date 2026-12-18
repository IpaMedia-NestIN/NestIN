import { useEffect, useSyncExternalStore } from 'react';
import { subscribeTables, supabase, useCloud, type CloudState } from './cloud';
import type { Kid, SectionId } from './types';
import { classesOfTeacher, type ClassesState } from './classes';

/** Colloqui genitori-maestra: slot per sezione, prenotazioni con conferma della maestra. */
export type BookingStatus = 'attesa' | 'confermato' | 'rifiutato';
export interface Booking {
  kidId: number; status: BookingStatus; note?: string;
  /** Prenotazione forzata dall'Amministratore (fuori dalle regole abituali): chi e quando (ISO). */
  forced?: { by: string; at: string };
}
export interface MeetingSlot {
  id: number;
  /** Sezione (slot creati prima delle classi: li vede la sezione intera) */
  sec: SectionId;
  date: string;
  time: string;
  mins: number;
  booking?: Booking;
  /** Maestra che riceve */
  teacherId?: string;
  teacherName?: string;
  /** Slot per una classe: lo possono prenotare le famiglie dei bambini della classe */
  classId?: number;
  /** Slot per i bambini di una maestra: solo questi bambini possono prenotarlo */
  kidIds?: number[];
}

/** Lo slot è prenotabile dalla famiglia di questo bambino? */
export function slotVisibleTo(s: MeetingSlot, kid: Kid, cls: ClassesState): boolean {
  if (s.kidIds) return s.kidIds.includes(kid.id);
  if (s.classId != null) {
    const c = cls.classes.find((x) => x.id === s.classId);
    return c ? c.kidIds.includes(kid.id) : s.sec === kid.sec;
  }
  return s.sec === kid.sec;
}

/** Bozza di slot da creare (senza id e prenotazione). */
export type SlotDraft = Omit<MeetingSlot, 'id' | 'booking'>;

const toMin = (t: string) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const toTime = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** Orari di partenza degli slot dentro una fascia (es. 16:30–18:00, 20 min, 5 di pausa → 16:30, 16:55, 17:20). */
export function slotTimes(from: string, to: string, mins: number, gap = 0): string[] {
  if (!from || !to || mins <= 0) return [];
  const out: string[] = [];
  for (let t = toMin(from); t + mins <= toMin(to); t += mins + Math.max(0, gap)) out.push(toTime(t));
  return out;
}

export interface SlotPlan {
  dates: string[];
  ranges: { from: string; to: string }[];
  mins: number;
  gap: number;
  /** Orari diversi per alcuni giorni (es. martedì 20 dalle 13, giovedì 22 dalle 16:30): vincono su `ranges`. */
  perDate?: Record<string, { from: string; to: string }[]>;
}

/** Tutti gli slot del piano (giorni × fasce orarie), in ordine. */
export function planSlots(p: SlotPlan): { date: string; time: string }[] {
  const timesOf = (ranges: { from: string; to: string }[]) =>
    [...new Set(ranges.flatMap((r) => slotTimes(r.from, r.to, p.mins, p.gap)))].sort();
  const common = timesOf(p.ranges);
  return [...p.dates].sort().flatMap((date) => {
    const own = p.perDate?.[date];
    return (own ? timesOf(own) : common).map((time) => ({ date, time }));
  });
}

/** Uno slot nuovo si sovrappone a uno esistente della stessa maestra (o della stessa sezione, se senza maestra)? */
export function overlaps(a: { date: string; time: string; mins: number }, b: { date: string; time: string; mins: number }): boolean {
  if (a.date !== b.date) return false;
  const s1 = toMin(a.time), s2 = toMin(b.time);
  return s1 < s2 + b.mins && s2 < s1 + a.mins;
}

/** "Oggi" della demo (ISO), preavviso minimo per prenotare e preavviso predefinito per modificare/annullare. */
export const DEMO_TODAY = '2026-10-02';
export const BOOK_DAYS = 2;
/** Predefinito; il valore vero lo sceglie l'Amministratore in Impostazioni (useChangeDays). */
export const CHANGE_DAYS = 7;
/** Predefinito dell'autoconferma delle prenotazioni (useAutoConfirm). */
export const AUTO_CONFIRM = true;
export const BOOKING_META: Record<BookingStatus, { label: string; cls: string }> = {
  attesa: { label: 'In attesa di conferma', cls: 'warn' },
  confermato: { label: 'Confermato', cls: 'ok' },
  rifiutato: { label: 'Rifiutato', cls: 'bad' }
};

/** Stato di una nuova prenotazione dei genitori: confermato con l'autoconferma, altrimenti in attesa. */
const bookedStatus = (): BookingStatus => (autoConfirmPref.get() ? 'confermato' : 'attesa');

/** Data di oggi in Italia (AAAA-MM-GG). */
export const realToday = (): string => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });
/**
 * "Oggi" per i colloqui: con i dati su Supabase è la data vera (i colloqui sono veri),
 * nella demo senza accesso resta DEMO_TODAY, come il resto dei dati di esempio.
 */
export const meetingsToday = (): string => (source === 'local' ? DEMO_TODAY : realToday());

const day = (iso: string) => new Date(iso + 'T00:00:00Z').getTime() / 86400000;
/** Giorni che mancano al colloquio. */
export const daysTo = (s: MeetingSlot): number => day(s.date) - day(meetingsToday());
/** Il genitore può modificare/annullare fino a `days` giorni prima (Impostazioni, predefinito 7). */
export const canChange = (s: MeetingSlot, days = CHANGE_DAYS): boolean => daysTo(s) >= days;
/** Il genitore può prenotare uno slot libero fino a 2 giorni prima. */
export const canBook = (s: MeetingSlot): boolean => daysTo(s) >= BOOK_DAYS;
export const isFree = (s: MeetingSlot): boolean => !s.booking || s.booking.status === 'rifiutato';
export const fmtDate = (iso: string): string =>
  new Date(iso + 'T12:00:00Z').toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

const B = { teacherId: 'demo-bea', teacherName: 'Teacher Bea' };
const C = { teacherId: 'demo-chiara', teacherName: 'Teacher Chiara' };
const T = { teacherId: 'demo-beatrice', teacherName: 'Teacher Beatrice' };
const INITIAL: MeetingSlot[] = [
  { id: 1, sec: 'farm', date: '2026-10-03', time: '16:30', mins: 20, ...B, booking: { kidId: 2, status: 'confermato' } },
  { id: 2, sec: 'farm', date: '2026-10-07', time: '16:30', mins: 20, ...B, booking: { kidId: 3, status: 'attesa' } },
  { id: 3, sec: 'farm', date: '2026-10-07', time: '16:50', mins: 20, ...B },
  { id: 4, sec: 'farm', date: '2026-10-07', time: '17:10', mins: 20, ...B },
  { id: 5, sec: 'farm', date: '2026-10-09', time: '16:30', mins: 20, ...B },
  { id: 6, sec: 'jungle', date: '2026-10-08', time: '16:45', mins: 20, ...C },
  { id: 7, sec: 'ocean', date: '2026-10-08', time: '17:00', mins: 20, ...T },
  { id: 8, sec: 'jungle', date: '2026-10-07', time: '16:30', mins: 20, ...C, booking: { kidId: 5, status: 'confermato' } },
  { id: 9, sec: 'jungle', date: '2026-10-07', time: '16:50', mins: 20, ...C },
  { id: 10, sec: 'ocean', date: '2026-10-07', time: '16:30', mins: 20, ...T, booking: { kidId: 8, status: 'confermato' } },
  { id: 11, sec: 'ocean', date: '2026-10-07', time: '17:10', mins: 20, ...T, booking: { kidId: 9, status: 'confermato' } }
];

/**
 * Dove stanno i colloqui:
 * - nel browser non si salva niente; solo nella demo senza server ci sono slot di esempio in memoria;
 * - personale o famiglia collegati: tabella meeting_slots su Supabase, in tempo reale.
 *   Il personale scrive direttamente (regole RLS); la famiglia prenota e annulla solo con le
 *   funzioni book_meeting / cancel_meeting, che controllano figlio, slot e preavviso di 2 giorni.
 */
const loadLocal = (): MeetingSlot[] => JSON.parse(JSON.stringify(INITIAL)) /* niente structuredClone: manca in Chrome < 98 (telefoni vecchi) */;
const sortSlots = (s: MeetingSlot[]) => [...s].sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));

let slotsState: MeetingSlot[] = loadLocal();
let source = 'local' as 'local' | 'staff' | 'family';
let meetingsError = null as string | null;
/** I colloqui del server sono arrivati almeno una volta (prima la lista vuota vuol dire "sto caricando"). */
let loaded = false;
let snap = { slots: slotsState, source, error: meetingsError, loaded };
const subs = new Set<() => void>();
const emit = () => { snap = { slots: slotsState, source, error: meetingsError, loaded }; subs.forEach((l) => l()); };


interface SlotRow {
  id: number; sec: SectionId; date: string; time: string; mins: number;
  teacher_id: string | null; teacher_name: string | null; class_id: number | null; kid_ids: number[] | null;
  booking_kid_id: number | null; booking_status: BookingStatus | null; booking_note: string | null;
  forced_by_name?: string | null; forced_at?: string | null;
}
const BASE_COLS = 'id, sec, date, time, mins, teacher_id, teacher_name, class_id, kid_ids, booking_kid_id, booking_status, booking_note';
/** Con il segno "forzata" (migrazione 20261209000003); se il server non lo ha ancora, si rilegge senza. */
const COLS = BASE_COLS + ', forced_by_name, forced_at';
const fromRow = (r: SlotRow): MeetingSlot => ({
  id: Number(r.id), sec: r.sec, date: r.date, time: r.time, mins: r.mins,
  ...(r.teacher_id ? { teacherId: r.teacher_id } : {}),
  ...(r.teacher_name ? { teacherName: r.teacher_name } : {}),
  ...(r.class_id != null ? { classId: r.class_id } : {}),
  ...(r.kid_ids ? { kidIds: r.kid_ids } : {}),
  ...(r.booking_kid_id != null && r.booking_status
    ? { booking: {
      kidId: r.booking_kid_id, status: r.booking_status, ...(r.booking_note ? { note: r.booking_note } : {}),
      ...(r.forced_at ? { forced: { by: r.forced_by_name || 'Amministratore', at: r.forced_at } } : {})
    } } : {})
});
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const toRow = (s: MeetingSlot) => ({
  id: s.id, sec: s.sec, date: s.date, time: s.time, mins: s.mins,
  teacher_id: s.teacherId && UUID.test(s.teacherId) ? s.teacherId : null,
  teacher_name: s.teacherName ?? null, class_id: s.classId ?? null, kid_ids: s.kidIds ?? null,
  booking_kid_id: s.booking?.kidId ?? null, booking_status: s.booking?.status ?? null, booking_note: s.booking?.note ?? null
});

async function reload() {
  if (!supabase || source === 'local') return;
  const read = (cols: string) => supabase!.from('meeting_slots').select(cols).order('date').order('time')
    .then((r) => ({ data: r.data as unknown as SlotRow[] | null, error: r.error }));
  let { data, error } = await read(COLS);
  if (error && /forced_/.test(error.message ?? '')) ({ data, error } = await read(BASE_COLS));
  if (error) { meetingsError = 'Supabase non risponde: i colloqui potrebbero non essere aggiornati.'; emit(); return; }
  slotsState = sortSlots((data ?? []).map(fromRow));
  meetingsError = null;
  loaded = true;
  emit();
}

const errText = (e: unknown): string => {
  const m = (e as { message?: string })?.message ?? String(e);
  return /fetch|network/i.test(m) ? 'Supabase non risponde. Controlla la connessione.' : m;
};
/** Scrittura su Supabase, poi rilettura (in caso d'errore torna lo stato del server). */
const remote = (fn: (sb: NonNullable<typeof supabase>) => PromiseLike<{ error: unknown }>) => {
  if (source === 'local' || !supabase) return;
  Promise.resolve(fn(supabase)).then((r) => {
    if (r.error) meetingsError = errText(r.error);
    void reload();
  }, (e) => { meetingsError = errText(e); void reload(); });
};

const save = (fn: (s: MeetingSlot[]) => MeetingSlot[]) => {
  slotsState = sortSlots(fn(slotsState));
  meetingsError = null;
  emit();
};

/** Collega i colloqui a Supabase quando c'è un accesso (personale o famiglia). Montato da useMeetings. */
let mounted = 0;
let offRealtime: (() => void) | null = null;
let boundTo = '';
function bind(c: CloudState) {
  const next = c.role === 'staff' ? 'staff' : c.role === 'family' ? 'family' : 'local';
  const key = `${next}:${c.userId ?? ''}`;
  if (key === boundTo) return;
  boundTo = key;
  offRealtime?.(); offRealtime = null;
  source = next;
  loaded = false;
  if (next === 'local' || !supabase) { source = 'local'; slotsState = loadLocal(); meetingsError = null; emit(); return; }
  slotsState = [];
  emit();
  void reload();
  offRealtime = subscribeTables('meetings', ['meeting_slots'], () => void reload());
}

const actions = {
  addSlot: (sec: SectionId, date: string, time: string, mins: number) => {
    const slot: MeetingSlot = { id: Date.now(), sec, date, time, mins };
    save((s) => [...s, slot]);
    remote((sb) => sb.from('meeting_slots').insert(toRow(slot)));
  },
  /**
   * Crea tanti slot in un colpo (generazione automatica) e dice quanti ne ha salvati davvero.
   * Con Supabase aspetta la risposta: se il server ne rifiuta qualcuno torna il numero salvato e l'errore.
   */
  addSlots: async (drafts: SlotDraft[]): Promise<{ saved: number; error?: string }> => {
    const base = Date.now();
    const made = drafts.map((d, i) => ({ ...d, id: base + i }));
    save((s) => [...s, ...made]);
    if (!made.length || source === 'local' || !supabase) return { saved: made.length };
    try {
      const r = await supabase.from('meeting_slots').insert(made.map(toRow)).select('id');
      const saved = r.data?.length ?? 0;
      if (r.error) meetingsError = errText(r.error);
      void reload();
      return r.error ? { saved, error: errText(r.error) } : { saved };
    } catch (e) {
      meetingsError = errText(e);
      void reload();
      return { saved: 0, error: errText(e) };
    }
  },
  removeSlots: (ids: number[]) => {
    save((s) => s.filter((x) => !ids.includes(x.id)));
    if (ids.length) remote((sb) => sb.from('meeting_slots').delete().in('id', ids));
  },
  removeSlot: (id: number) => {
    save((s) => s.filter((x) => x.id !== id));
    remote((sb) => sb.from('meeting_slots').delete().eq('id', id));
  },
  /** Maestra: conferma o rifiuta una richiesta. */
  setStatus: (id: number, status: BookingStatus) => {
    save((s) => s.map((x) => (x.id === id && x.booking ? { ...x, booking: { ...x.booking, status } } : x)));
    remote((sb) => sb.from('meeting_slots').update({ booking_status: status }).eq('id', id).not('booking_kid_id', 'is', null));
  },
  /** Genitore: prenota (o sposta, liberando lo slot precedente). */
  book: (id: number, kidId: number, note?: string, fromId?: number) => {
    save((s) => s.map((x) =>
      x.id === id ? { ...x, booking: { kidId, status: bookedStatus(), note } } : x.id === fromId ? { ...x, booking: undefined } : x));
    if (source === 'family') remote((sb) => sb.rpc('book_meeting', { p_slot: id, p_kid: kidId, p_note: note ?? null, p_from: fromId ?? null }));
    else remote(async (sb) => {
      if (fromId != null) {
        const r = await sb.from('meeting_slots').update({ booking_kid_id: null, booking_status: null, booking_note: null }).eq('id', fromId);
        if (r.error) return r;
      }
      return sb.from('meeting_slots').update({ booking_kid_id: kidId, booking_status: bookedStatus(), booking_note: note ?? null, booked_at: new Date().toISOString() }).eq('id', id);
    });
  },
  /** Personale: assegna uno slot a un bambino (confermato subito) o lo sposta da fromId. */
  assign: (id: number, kidId: number, fromId?: number) => {
    save((s) => s.map((x) =>
      x.id === id ? { ...x, booking: { kidId, status: 'confermato' as const } } : x.id === fromId ? { ...x, booking: undefined } : x));
    remote((sb) => sb.rpc('assign_meeting', { p_slot: id, p_kid: kidId, p_from: fromId ?? null }));
  },
  /**
   * Amministratore: prenotazione forzata, senza le regole abituali (maestra/classe del bambino,
   * un colloquio per maestra, preavviso). Es. la mamma che vuole due colloqui per i suoi figli.
   * Confermata subito, segnata "forzata" con autore e ora; la famiglia e la maestra ricevono un avviso.
   */
  forceBook: (id: number, kidId: number, note?: string) => {
    save((s) => s.map((x) => (x.id === id
      ? { ...x, booking: { kidId, status: 'confermato' as const, ...(note ? { note } : {}), forced: { by: 'Tu', at: new Date().toISOString() } } } : x)));
    remote((sb) => sb.rpc('admin_force_book_meeting', { p_slot: id, p_kid: kidId, p_note: note ?? null }));
  },
  /** Personale: libera uno slot prenotato o assegnato (la famiglia riceve un avviso). */
  release: (id: number, alsoDelete = false) => {
    save((s) => (alsoDelete ? s.filter((x) => x.id !== id) : s.map((x) => (x.id === id ? { ...x, booking: undefined } : x))));
    remote(async (sb) => {
      const r = await sb.rpc('release_meeting', { p_slot: id });
      if (r.error || !alsoDelete) return r;
      return sb.from('meeting_slots').delete().eq('id', id);
    });
  },
  /** Personale: sposta un colloquio prenotato a un nuovo giorno/orario (lo slot stesso cambia; la famiglia riceve un avviso). */
  reschedule: (id: number, date: string, time: string) => {
    save((s) => s.map((x) => (x.id === id && x.booking ? { ...x, date, time, booking: { ...x.booking, status: 'confermato' as const } } : x)));
    remote((sb) => sb.rpc('reschedule_meeting', { p_slot: id, p_date: date, p_time: time }));
  },
  cancel: (id: number) => {
    save((s) => s.map((x) => (x.id === id ? { ...x, booking: undefined } : x)));
    if (source === 'family') remote((sb) => sb.rpc('cancel_meeting', { p_slot: id }));
    else remote((sb) => sb.from('meeting_slots').update({ booking_kid_id: null, booking_status: null, booking_note: null, reminder_sent_at: null }).eq('id', id));
  }
};

/**
 * Colloqui condivisi da tutta l'app. Stessa firma di prima; in più `source` (dove stanno i dati)
 * ed `error` (messaggio se Supabase rifiuta o non risponde, es. "Orario già prenotato").
 */
export function useMeetings() {
  const cloud = useCloud();
  useEffect(() => {
    mounted++;
    return () => { mounted--; if (!mounted) { offRealtime?.(); offRealtime = null; boundTo = ''; } };
  }, []);
  useEffect(() => { if (cloud.role !== 'loading') bind(cloud); }, [cloud]);
  const s = useSyncExternalStore((l) => { subs.add(l); return () => { subs.delete(l); }; }, () => snap, () => snap);
  return { slots: s.slots, source: s.source, error: s.error, loaded: s.loaded, ...actions };
}

/**
 * Lo slot è della maestra? Sì se l'ha creato lei (teacherId); gli slot vecchi senza maestra
 * contano per le maestre delle classi di quella sezione.
 */
export function slotOfTeacher(s: MeetingSlot, teacherId: string, cls: ClassesState): boolean {
  if (s.teacherId) return s.teacherId === teacherId;
  return classesOfTeacher(cls, teacherId).some((c) => c.sec === s.sec);
}

/** Colori delle maestre nei colloqui (uno per maestra, nell'ordine dell'elenco maestre). */
export const TEACHER_COLORS = ['#2a7bbf', '#d9480f', '#2f9e44', '#9c36b5', '#e0a21a', '#0c8599', '#c2255c', '#5c7cfa', '#868e96'];
/** Colore della maestra: stesso colore in tutte le pagine dei colloqui. */
export function teacherColor(teacherId: string | undefined, cls: { teachers: { id: string }[] }): string {
  if (!teacherId) return '#17305e';
  const i = cls.teachers.findIndex((t) => t.id === teacherId);
  if (i >= 0) return TEACHER_COLORS[i % TEACHER_COLORS.length];
  let h = 0;
  for (const ch of teacherId) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return TEACHER_COLORS[h % TEACHER_COLORS.length];
}

/**
 * Preferenze dei colloqui scelte dall'Amministratore in Impostazioni (school_prefs id=1).
 * Le famiglie non leggono school_prefs: usano le funzioni meeting_change_days() e meeting_auto_confirm().
 * Nella demo senza server restano i valori predefiniti.
 */
function schoolPref<T>(rpc: string, column: string, fallback: T, valid: (x: unknown) => x is T) {
  let value = fallback;
  let bound = '';
  const subs = new Set<() => void>();
  const emit = () => subs.forEach((l) => l());
  const load = async () => {
    if (!supabase) return;
    const { data, error } = await supabase.rpc(rpc);
    if (!error && valid(data)) { value = data; emit(); }
  };
  const get = () => value;
  function use(): [T, (v: T) => void] {
    const cloud = useCloud();
    useEffect(() => {
      if (cloud.role === 'loading') return;
      const key = cloud.role === 'staff' || cloud.role === 'family' ? `${cloud.role}:${cloud.userId ?? ''}` : 'local';
      if (key === bound) return;
      bound = key;
      if (key === 'local') { value = fallback; emit(); return; }
      void load();
    }, [cloud]);
    const v = useSyncExternalStore((l) => { subs.add(l); return () => { subs.delete(l); }; }, get, get);
    const set = (val: T) => {
      value = val; emit();
      if (supabase && cloud.role === 'staff') {
        void supabase.from('school_prefs').upsert({ id: 1, [column]: val, updated_at: new Date().toISOString() })
          .then(({ error }) => { if (error) void load(); });
      }
    };
    return [v, set];
  }
  return { use, get };
}

/** Fino a quanti giorni prima i genitori possono modificare o annullare (school_prefs.meeting_change_days). */
const changeDaysPref = schoolPref('meeting_change_days', 'meeting_change_days', CHANGE_DAYS,
  (x): x is number => typeof x === 'number');
export function useChangeDays(): [number, (n: number) => void] {
  const [v, set] = changeDaysPref.use();
  return [v, (n: number) => set(Math.max(0, Math.min(60, Math.round(n))))];
}

/**
 * Autoconferma (school_prefs.meeting_auto_confirm): true = la prenotazione dei genitori è confermata subito,
 * false = resta "In attesa di conferma" finché la maestra non conferma.
 */
const autoConfirmPref = schoolPref('meeting_auto_confirm', 'meeting_auto_confirm', AUTO_CONFIRM,
  (x): x is boolean => typeof x === 'boolean');
export const useAutoConfirm = (): [boolean, (v: boolean) => void] => autoConfirmPref.use();

/**
 * «Le maestre vedono solo i propri bambini» (school_prefs.teacher_own_kids, predefinito sì).
 * Lo applica il database (regole RLS): qui serve solo per mostrarlo e cambiarlo in Impostazioni.
 */
export const TEACHER_OWN_KIDS = true;
const teacherOwnKidsPref = schoolPref('teacher_own_kids', 'teacher_own_kids', TEACHER_OWN_KIDS,
  (x): x is boolean => typeof x === 'boolean');
export const useTeacherOwnKids = (): [boolean, (v: boolean) => void] => teacherOwnKidsPref.use();
