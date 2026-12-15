import { useEffect, useRef } from 'react';
import { etaDa, subscribeTables, supabase, useCloud, type Course, type Kid, type Payer } from '@nestin/shared';

/** Anagrafica e listino come arrivano da Supabase. */
export interface CloudCatalog {
  kids: Kid[];
  payers: Record<number, Payer>;
  courses: Course[];
  enrollments: Record<number, number[]>;
}

/** Riga di Supabase → corso (stessa forma ogni volta, per confrontare le modifiche). */
const hm = (t: string | null): string | undefined => (t ? t.slice(0, 5) : undefined);
function courseFromRow(r: { id: number; name: string; price: number | string; hours: number | string; descr: string; days: number[] | null; start_time: string | null; end_time: string | null; sec: string | null; class_id: number | null; teacher: string | null }): Course {
  return {
    id: r.id, name: r.name, price: Number(r.price), hours: Number(r.hours), desc: r.descr,
    days: [...(r.days ?? [])].sort((a, b) => a - b), start: hm(r.start_time), end: hm(r.end_time),
    sec: (r.sec ?? undefined) as Course['sec'], classId: r.class_id ?? undefined, teacher: r.teacher ?? ''
  };
}
/** Corso → riga di Supabase */
export const courseRow = (c: Course) => ({
  id: c.id, name: c.name, price: c.price, hours: c.hours, descr: c.desc,
  days: c.days ?? [], start_time: c.start || null, end_time: c.end || null,
  sec: c.sec ?? null, class_id: c.classId ?? null, teacher: c.teacher ?? ''
});

async function fetchCourses() {
  const sb = supabase!;
  const [c, e] = await Promise.all([
    sb.from('courses').select('id, name, price, hours, descr, days, start_time, end_time, sec, class_id, teacher').order('id'),
    sb.from('enrollments').select('kid_id, course_id')
  ]);
  if (c.error) throw c.error;
  if (e.error) throw e.error;
  const courses: Course[] = c.data.map(courseFromRow);
  const enrollments: Record<number, number[]> = {};
  for (const r of e.data) (enrollments[r.kid_id] ??= []).push(r.course_id);
  return { courses, enrollments };
}

/** Insegnante: corsi (senza prezzi) e iscrizioni, in sola lettura, dalle funzioni staff_courses/staff_enrollments. */
async function fetchCoursesNoPrice() {
  const sb = supabase!;
  const [c, e] = await Promise.all([sb.rpc('staff_courses'), sb.rpc('staff_enrollments')]);
  if (c.error) throw c.error;
  if (e.error) throw e.error;
  const courses: Course[] = (c.data as Parameters<typeof courseFromRow>[0][]).map((r) => courseFromRow({ ...r, price: 0 }));
  const enrollments: Record<number, number[]> = {};
  for (const r of e.data as { kid_id: number; course_id: number }[]) (enrollments[r.kid_id] ??= []).push(r.course_id);
  return { courses, enrollments };
}

async function fetchKids() {
  const first = await supabase!.from('kids').select('id, sec, name, family_id, info, families(payer), kid_payers(payer)').order('id');
  let data: unknown[] | null = first.data;
  let error = first.error;
  // Database non ancora aggiornato (manca kid_payers): si leggono i bambini senza intestatario dedicato.
  if (error && /kid_payers|PGRST200/i.test(`${error.code} ${error.message}`)) {
    const again = await supabase!.from('kids').select('id, sec, name, family_id, info, families(payer)').order('id');
    data = again.data; error = again.error;
  }
  if (error) throw error;
  const kids: Kid[] = [];
  const payers: Record<number, Payer> = {};
  for (const r of data as unknown as { id: number; sec: Kid['sec']; name: string; family_id: number | null; info: Partial<Kid> & { payer?: Payer }; families: { payer: Payer } | null; kid_payers: { payer: Payer } | { payer: Payer }[] | null }[]) {
    // L'intestatario scritto in "Modifica dati" (tabella kid_payers, solo chi ha Fatturazione) vale più di quello della famiglia
    const { payer: old, ...info } = r.info ?? {};
    const kp = Array.isArray(r.kid_payers) ? r.kid_payers[0] : r.kid_payers;
    const own = kp?.payer ?? old;
    const eta = info.nascita ? etaDa(info.nascita) : info.eta;
    kids.push({ nota: '', contatto: '', delega: '—', present: false, ingresso: '—', ...info, eta: eta ?? '—', id: r.id, sec: r.sec, name: r.name, familyId: r.family_id });
    const payer = own?.name?.trim() ? own : r.families?.payer;
    if (payer) payers[r.id] = payer;
  }
  return { kids, payers };
}

const pairs = (e: Record<number, number[]>, kidIds: Set<number>) =>
  new Set(Object.entries(e).flatMap(([k, cs]) => (kidIds.has(Number(k)) ? cs.map((c) => `${k}:${c}`) : [])));

/**
 * Per il gestore collegato: carica bambini, intestatari, listino corsi e iscrizioni da Supabase,
 * poi salva lì ogni modifica a corsi e iscrizioni (anche da altri dispositivi, in tempo reale).
 * Presenze, diario & co. sono in opsSync.ts.
 */
export function useCloudCatalog(
  courses: Course[], enrollments: Record<number, number[]>,
  apply: (c: Partial<CloudCatalog>) => void, onError: (msg: string | null) => void,
  /** Il ruolo ha Corsi o Fatturazione: carica anche intestatari, listino e iscrizioni */
  full: boolean
) {
  const cloud = useCloud();
  /** Amministratore: anagrafica, intestatari, listino e iscrizioni. Insegnante: solo i bambini. */
  const ready = cloud.role === 'staff' && !cloud.mustChangePassword && !!cloud.userId && !!supabase;
  const staff = ready && full;
  const teacher = ready && !full;
  /** Ultimo stato noto di Supabase: serve a capire cosa è cambiato in locale. */
  const snap = useRef<{ courses: Course[]; enrollments: Record<number, number[]>; kidIds: Set<number> } | null>(null);

  useEffect(() => {
    if (!teacher) return;
    let alive = true;
    const load = () => {
      fetchKids().then((k) => { if (alive) { apply({ kids: k.kids }); onError(null); } },
        () => { if (alive) onError('Supabase non risponde: non riesco a leggere i dati. Riprova tra poco.'); });
      // Corsi dei bambini (nome e orario, niente prezzi): se la funzione manca o il ruolo non può, restano vuoti.
      fetchCoursesNoPrice().then((c) => { if (alive) apply(c); }, () => {});
    };
    load();
    // Bambini visibili alla maestra: cambiano con le sue classi/bambini e con l'impostazione
    // «Le maestre vedono solo i propri bambini», quindi si rileggono quando cambiano.
    const off = subscribeTables('teacherKids', ['kids', 'class_kids', 'teacher_links', 'school_prefs', 'enrollments'], load);
    return () => { alive = false; off(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [teacher, cloud.userId]);

  /** Rilegge tutto da Supabase (es. dopo aver aggiunto una famiglia da XML). */
  const reloadRef = useRef<(() => Promise<void>) | null>(null);

  useEffect(() => {
    if (!staff) { snap.current = null; reloadRef.current = null; return; }
    let alive = true;
    const loadCourses = async (kidIds: Set<number>) => {
      const c = await fetchCourses();
      if (!alive) return;
      snap.current = { ...c, kidIds };
      apply(c);
    };
    const loadAll = async () => {
      try {
        const k = await fetchKids();
        if (!alive) return;
        apply(k);
        await loadCourses(new Set(k.kids.map((x) => x.id)));
        onError(null);
      } catch {
        onError('Supabase non risponde: non riesco a leggere i dati. Riprova tra poco.');
      }
    };
    reloadRef.current = loadAll;
    void loadAll();
    const off = subscribeTables('catalog', ['courses', 'enrollments'], () => {
      if (snap.current) loadCourses(snap.current.kidIds).catch(() => {});
    });
    return () => { alive = false; off(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [staff, cloud.userId]);

  // Salva su Supabase le differenze di listino e iscrizioni.
  useEffect(() => {
    const s = snap.current;
    if (!staff || !s) return;
    const sb = supabase!;
    const prevById = new Map(s.courses.map((c) => [c.id, c]));
    const upserts = courses.filter((c) => JSON.stringify(prevById.get(c.id)) !== JSON.stringify(c));
    const removed = s.courses.filter((c) => !courses.some((x) => x.id === c.id)).map((c) => c.id);
    const before = pairs(s.enrollments, s.kidIds);
    const after = pairs(enrollments, s.kidIds);
    const add = [...after].filter((p) => !before.has(p));
    const del = [...before].filter((p) => !after.has(p));
    if (!upserts.length && !removed.length && !add.length && !del.length) return;
    snap.current = { ...s, courses, enrollments };
    (async () => {
      if (upserts.length) {
        const { error } = await sb.from('courses').upsert(upserts.map(courseRow));
        if (error) throw error;
      }
      if (removed.length) { const { error } = await sb.from('courses').delete().in('id', removed); if (error) throw error; }
      if (add.length) {
        const rows = add.map((p) => { const [k, c] = p.split(':').map(Number); return { kid_id: k, course_id: c }; });
        const { error } = await sb.from('enrollments').upsert(rows, { ignoreDuplicates: true });
        if (error) throw error;
      }
      for (const p of del) {
        const [k, c] = p.split(':').map(Number);
        const { error } = await sb.from('enrollments').delete().eq('kid_id', k).eq('course_id', c);
        if (error) throw error;
      }
      onError(null);
    })().catch((e: { message?: string }) => onError(`Non sono riuscito a salvare corsi o iscrizioni su Supabase: ${e?.message ?? 'riprova'}.`));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [staff, courses, enrollments]);

  /**
   * Salva subito un corso del listino e aspetta la risposta di Supabase: restituisce il messaggio
   * d'errore da mostrare, oppure null se è andato tutto bene (o se si lavora senza server).
   */
  const writeCourse = async (c: Course): Promise<string | null> => {
    const s = snap.current;
    if (!staff || !s) return null;
    const { data, error } = await supabase!.from('courses').upsert(courseRow(c)).select('id');
    if (error) {
      return error.code === '42501'
        ? 'Il vostro ruolo non ha il permesso di modificare i corsi: chiedete all’Amministratore di abilitare Corsi in Permessi.'
        : `Non sono riuscito a salvare il corso su Supabase: ${error.message}`;
    }
    if (!data?.length) return 'Supabase non ha salvato il corso: il vostro ruolo non ha il permesso di modificarlo.';
    // Il corso è già sul server: la sincronizzazione automatica non deve rimandarlo.
    const cur = snap.current ?? s;
    snap.current = { ...cur, courses: cur.courses.some((x) => x.id === c.id) ? cur.courses.map((x) => (x.id === c.id ? c : x)) : [...cur.courses, c] };
    return null;
  };

  return { reload: () => reloadRef.current?.() ?? Promise.resolve(), writeCourse };
}
