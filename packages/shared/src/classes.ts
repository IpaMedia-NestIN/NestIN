import { useEffect, useSyncExternalStore } from 'react';
import { INITIAL_KIDS, SECTIONS, SECTION_IDS } from './data';
import type { SectionId } from './types';
import { subscribeTables, supabase, useCloud } from './cloud';

/**
 * Classi composte da bambini e maestre associate alle classi o ai singoli bambini.
 * Il modo (per classe / per bambino) lo sceglie l'Amministratore in Impostazioni.
 *
 * Tutto sta su Supabase: nel browser non si salva niente. Solo nella demo senza server
 * (Supabase non raggiungibile) si lavora su dati di esempio in memoria, persi ricaricando.
 * Personale collegato: da Supabase (tabelle classes, class_kids, teacher_links, school_prefs);
 * scrive solo l'Amministratore, le insegnanti leggono (regole RLS).
 */
export type AssignMode = 'class' | 'kid';
export const ASSIGN_MODE_LABEL: Record<AssignMode, string> = { class: 'Per classe', kid: 'Per singolo bambino' };

/**
 * Come è organizzata la scuola (Impostazioni → Organizzazione):
 * - sezioni_classi: ogni sezione contiene una o più classi (1 a molti);
 * - solo_classi: si usano solo le classi, le sezioni non si vedono;
 * - solo_sezioni: si usano solo le sezioni; dietro le quinte ogni sezione ha una sua classe,
 *   tenuta allineata in automatico, così maestre e colloqui funzionano come prima.
 */
export type Structure = 'sezioni_classi' | 'solo_classi' | 'solo_sezioni';
export const STRUCTURES: { id: Structure; label: string; desc: string }[] = [
  { id: 'sezioni_classi', label: 'Sezioni con classi', desc: 'Ogni sezione (es. Farm) contiene una o più classi. Ogni classe appartiene a una sezione e accoglie solo bambini di quella sezione.' },
  { id: 'solo_classi', label: 'Solo classi', desc: 'Si lavora solo con le classi: le sezioni spariscono da menu, schede e filtri.' },
  { id: 'solo_sezioni', label: 'Solo sezioni', desc: 'Si lavora solo con le sezioni: le maestre si associano alle sezioni e i bambini seguono la propria sezione, senza classi da comporre.' }
];
export const showSections = (s: Structure) => s !== 'solo_classi';
export const showClasses = (s: Structure) => s !== 'solo_sezioni';
/** Come si chiama il gruppo di bambini nei testi: "classe" o "sezione". */
export const groupWord = (s: Structure) => (s === 'solo_sezioni' ? 'sezione' : 'classe');

/**
 * Come si collegano i corsi (Impostazioni): al singolo bambino (predefinito, spunte bambino per bambino)
 * oppure alla classe (il corso vale per tutti i bambini della classe: scheda, Panoramica, fatture).
 */
export type CourseLink = 'kid' | 'class';
export const COURSE_LINKS: { id: CourseLink; label: string; desc: string }[] = [
  { id: 'kid', label: 'Al singolo bambino', desc: 'Spunti i corsi bambino per bambino (pagina Corsi o scheda del bambino). Va bene quando ogni famiglia sceglie i propri corsi.' },
  { id: 'class', label: 'Alla classe', desc: 'Assegni il corso a una classe: vale per tutti i bambini che ne fanno parte, anche quelli aggiunti dopo, e entra nelle loro fatture.' }
];

export interface SchoolClass {
  id: number; name: string; sec?: SectionId; kidIds: number[];
  /** Giorno della settimana (1 = lunedì … 7 = domenica) e orario "HH:MM", se la classe ha un orario fisso. */
  day?: number; start?: string; end?: string;
}

/** Giorni della settimana, abbreviati come nei nomi delle classi. */
export const WEEKDAY_SHORT = ['Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab', 'Dom'];
export const WEEKDAY_LONG = ['Lunedì', 'Martedì', 'Mercoledì', 'Giovedì', 'Venerdì', 'Sabato', 'Domenica'];
const SCHEDULE_RE = /(?:^|[\s·])(lun|mar|mer|gio|ven|sab|dom)[a-zì]*\.?\s+(\d{1,2})[:.](\d{2})\s*[-–]\s*(\d{1,2})[:.](\d{2})/i;
const hhmm = (h: string, m: string) => `${h.padStart(2, '0')}:${m}`;

/**
 * Giorno e orario di una classe. Li ricava dal nome ("Green · Kid's Box 1 · Mar 16:20-17:40"),
 * come fa anche il database (trigger su classes), altrimenti usa i campi salvati.
 */
export function classSchedule(c: SchoolClass): { day: number; start: string; end: string } | null {
  const m = SCHEDULE_RE.exec(c.name);
  if (m) {
    const day = ['lun', 'mar', 'mer', 'gio', 'ven', 'sab', 'dom'].indexOf(m[1].toLowerCase()) + 1;
    return { day, start: hhmm(m[2], m[3]), end: hhmm(m[4], m[5]) };
  }
  if (c.day && c.start && c.end) return { day: c.day, start: c.start.slice(0, 5), end: c.end.slice(0, 5) };
  return null;
}

/** Nome della classe senza sezione iniziale e senza giorno/orario finali (es. "Kid's Box 1"). */
export function classShortName(c: SchoolClass, sectionName?: string): string {
  let parts = c.name.split('·').map((x) => x.trim()).filter(Boolean);
  if (parts.length > 1 && SCHEDULE_RE.test(' ' + parts[parts.length - 1])) parts = parts.slice(0, -1);
  if (parts.length > 1 && sectionName && parts[0].toLowerCase() === sectionName.toLowerCase()) parts = parts.slice(1);
  return parts.join(' · ') || c.name;
}
/** Maestra: nella demo id inventato ("demo-…"), con l'accesso l'id utente Supabase. */
export interface Teacher { id: string; name: string }
/** Collegamento maestra → classe oppure maestra → bambino. */
export interface TeacherLink { teacherId: string; classId?: number; kidId?: number }
export interface ClassesState {
  mode: AssignMode; structure: Structure; classes: SchoolClass[]; links: TeacherLink[];
  /** Corsi per bambino (predefinito) o per classe */
  courseLink: CourseLink;
  /** Corsi assegnati a ogni classe (id classe → id corsi), usati quando courseLink = 'class' */
  classCourses: Record<number, number[]>;
}

/** Maestre di esempio per la demo senza accesso (nomi inventati). */
export const DEMO_TEACHERS: Teacher[] = [
  // Nomi delle teachers pubblicati sul sito della scuola; l'abbinamento alle classi è solo per la demo.
  { id: 'demo-bea', name: 'Teacher Bea' },
  { id: 'demo-chiara', name: 'Teacher Chiara' },
  { id: 'demo-beatrice', name: 'Teacher Beatrice' }
];

const INITIAL: ClassesState = {
  mode: 'class',
  courseLink: 'kid',
  // Demo: inglese alla prima classe, così passando a "Alla classe" si vede subito l'effetto.
  classCourses: { 1: [1] },
  structure: 'sezioni_classi',
  classes: SECTION_IDS.map((sec, i) => ({
    id: i + 1, name: SECTIONS[sec].name, sec, kidIds: INITIAL_KIDS.filter((k) => k.sec === sec).map((k) => k.id),
    // Orario di esempio per l'Agenda settimanale della demo
    day: (i % 5) + 1, start: i % 2 ? '16:30' : '15:00', end: i % 2 ? '17:30' : '16:20'
  })),
  links: [
    { teacherId: 'demo-bea', classId: 1 },
    { teacherId: 'demo-chiara', classId: 2 },
    { teacherId: 'demo-beatrice', classId: 3 }
  ]
};

const loadLocal = (): ClassesState => JSON.parse(JSON.stringify(INITIAL)) /* niente structuredClone: manca in Chrome < 98 (telefoni vecchi) */;

/** Stato unico per tutta l'app (più pagine, stessi dati). */
let state: ClassesState = loadLocal();
/** 'local' = demo senza server (in memoria); 'admin' / 'teacher' = dati da Supabase. */
let source = 'local' as 'local' | 'admin' | 'teacher' | 'family';
let teachers: Teacher[] = DEMO_TEACHERS;
let cloudError = null as string | null;
const listeners = new Set<() => void>();
let snapshot: { state: ClassesState; teachers: Teacher[]; source: typeof source; cloudError: string | null } = { state, teachers, source, cloudError };
const emit = () => { snapshot = { state, teachers, source, cloudError }; listeners.forEach((l) => l()); };
const setState = (s: ClassesState) => { state = s; emit(); };

async function fetchCloud(role: 'admin' | 'teacher' | 'family', userId: string, myName?: string) {
  const sb = supabase!;
  // La famiglia (NestApp) vede solo le classi dei propri figli: niente maestre né impostazioni.
  const none = Promise.resolve({ data: [] as { teacher_id: string; class_id: number | null; kid_id: number | null }[], error: null });
  const [c, ck, tl, p] = await Promise.all([
    // Giorno e orario (migrazione 20261207000003): se le colonne non ci sono ancora si leggono dal nome.
    sb.from('classes').select('id, name, sec, day, start_time, end_time').order('id')
      .then((r) => (r.error ? sb.from('classes').select('id, name, sec').order('id') : r)),
    sb.from('class_kids').select('class_id, kid_id'),
    role === 'family' ? none : sb.from('teacher_links').select('teacher_id, class_id, kid_id'),
    role === 'family' ? Promise.resolve({ data: null, error: null }) : sb.from('school_prefs').select('teacher_assign').eq('id', 1).maybeSingle()
  ]);
  for (const r of [c, ck, tl, p]) if (r.error) throw r.error;
  // Letto a parte: se la colonna non c'è ancora si resta su "sezioni con classi".
  const st = role === 'family' ? null : await sb.from('school_prefs').select('structure').eq('id', 1).maybeSingle();
  const structure = ((st && !st.error && (st.data as { structure?: string } | null)?.structure) || 'sezioni_classi') as Structure;
  // Collegamento dei corsi (migrazione 20261209000001): se colonna o tabella mancano si resta "per bambino".
  const cl = role === 'family' ? null : await sb.from('school_prefs').select('course_link').eq('id', 1).maybeSingle();
  const courseLink: CourseLink = (cl && !cl.error && (cl.data as { course_link?: string } | null)?.course_link) === 'class' ? 'class' : 'kid';
  const cc = role === 'family' ? null : await sb.from('class_courses').select('class_id, course_id');
  const classCourses: Record<number, number[]> = {};
  if (cc && !cc.error) for (const r of cc.data as { class_id: number; course_id: number }[]) (classCourses[r.class_id] ??= []).push(r.course_id);
  const classes: SchoolClass[] = c.data!.map((r) => ({
    id: r.id, name: r.name, sec: (r.sec ?? undefined) as SectionId | undefined,
    ...('day' in r && r.day ? { day: r.day as number, start: (r as { start_time?: string }).start_time ?? undefined, end: (r as { end_time?: string }).end_time ?? undefined } : {}),
    kidIds: ck.data!.filter((x) => x.class_id === r.id).map((x) => x.kid_id)
  }));
  const links: TeacherLink[] = tl.data!.map((r) => ({ teacherId: r.teacher_id, classId: r.class_id ?? undefined, kidId: r.kid_id ?? undefined }));
  let list: Teacher[] = role === 'family' ? [] : [{ id: userId, name: myName || 'Io' }];
  if (role === 'admin') {
    const s = await sb.from('staff').select('user_id, name, email, role, active').order('name');
    if (s.error) throw s.error;
    list = s.data.filter((x) => x.active && x.role === 'teacher').map((x) => ({ id: x.user_id, name: x.name || x.email || 'Insegnante' }));
  }
  return { state: { mode: (p.data?.teacher_assign ?? 'class') as AssignMode, structure, classes, links, courseLink, classCourses }, teachers: list };
}

/**
 * Da montare una volta (App di NestIN e di NestApp): collega le classi a Supabase quando il personale
 * o una famiglia hanno fatto l'accesso.
 */
export function useClassesCloud() {
  const cloud = useCloud();
  const role = !supabase ? null
    : cloud.role === 'staff' ? (cloud.staffRole === 'admin' ? 'admin' : 'teacher')
      : cloud.role === 'family' ? 'family' : null;
  useEffect(() => {
    if (!role || !cloud.userId) {
      if (source !== 'local') { source = 'local'; teachers = DEMO_TEACHERS; state = loadLocal(); cloudError = null; emit(); }
      return;
    }
    let alive = true;
    const load = () => fetchCloud(role, cloud.userId!, cloud.name).then((r) => {
      if (!alive) return;
      source = role; teachers = r.teachers; state = r.state; cloudError = null; emit();
    }, () => { if (alive) { cloudError = 'Supabase non risponde: non riesco a leggere classi e maestre. Riprova tra poco.'; emit(); } });
    void load();
    const off = subscribeTables('classes', ['classes', 'class_kids', 'teacher_links', 'school_prefs', 'class_courses'], () => void load());
    return () => { alive = false; off(); };
  }, [role, cloud.userId, cloud.name]);
}

/** Scrive su Supabase se l'Amministratore è collegato (nella demo senza server resta solo in memoria). */
const remote = (fn: (sb: NonNullable<typeof supabase>) => PromiseLike<{ error: unknown }>) => {
  if (source !== 'admin' || !supabase) return;
  Promise.resolve(fn(supabase)).then((r) => {
    if (r.error) { cloudError = 'Non sono riuscito a salvare classi o maestre su Supabase: riprova.'; emit(); }
    else if (cloudError) { cloudError = null; emit(); }
  }, () => { cloudError = 'Supabase non risponde: riprova.'; emit(); });
};

/** Come `remote`, ma scrive anche per un'Insegnante con la sezione Corsi: decidono le regole RLS. */
const remoteStaff = (fn: (sb: NonNullable<typeof supabase>) => PromiseLike<{ error: unknown }>) => {
  if ((source !== 'admin' && source !== 'teacher') || !supabase) return;
  Promise.resolve(fn(supabase)).then((r) => {
    if (r.error) { cloudError = 'Non sono riuscito a salvare i corsi della classe su Supabase: riprova.'; emit(); }
    else if (cloudError) { cloudError = null; emit(); }
  }, () => { cloudError = 'Supabase non risponde: riprova.'; emit(); });
};

const sameLink = (a: TeacherLink, b: TeacherLink) => a.teacherId === b.teacherId && a.classId === b.classId && a.kidId === b.kidId;

export const classActions = {
  setMode(mode: AssignMode) {
    setState({ ...state, mode });
    remote((sb) => sb.from('school_prefs').upsert({ id: 1, teacher_assign: mode, updated_at: new Date().toISOString() }));
  },
  setStructure(structure: Structure) {
    setState({ ...state, structure });
    remote((sb) => sb.from('school_prefs').upsert({ id: 1, structure, updated_at: new Date().toISOString() }));
  },
  setCourseLink(courseLink: CourseLink) {
    setState({ ...state, courseLink });
    remote((sb) => sb.from('school_prefs').upsert({ id: 1, course_link: courseLink, updated_at: new Date().toISOString() }));
  },
  /** Assegna (on) o toglie (off) dei corsi a delle classi. */
  setClassCourses(classIds: number[], courseIds: number[], on: boolean) {
    const next = { ...state.classCourses };
    for (const id of classIds) {
      const cur = next[id] ?? [];
      next[id] = on ? [...cur, ...courseIds.filter((c) => !cur.includes(c))] : cur.filter((c) => !courseIds.includes(c));
    }
    setState({ ...state, classCourses: next });
    remoteStaff((sb) => on
      ? sb.from('class_courses').upsert(classIds.flatMap((cl) => courseIds.map((co) => ({ class_id: cl, course_id: co }))), { ignoreDuplicates: true })
      : sb.from('class_courses').delete().in('class_id', classIds).in('course_id', courseIds));
  },
  /** Corso eliminato dal listino: sparisce anche dalle classi (sul server ci pensa la cascata). */
  forgetCourse(courseId: number) {
    setState({ ...state, classCourses: Object.fromEntries(Object.entries(state.classCourses).map(([k, v]) => [k, v.filter((c) => c !== courseId)])) });
  },
  /** Cambia la sezione a cui appartiene una classe. */
  setClassSec(id: number, sec: SectionId | undefined) {
    setState({ ...state, classes: state.classes.map((c) => (c.id === id ? { ...c, sec } : c)) });
    remote((sb) => sb.from('classes').update({ sec: sec ?? null }).eq('id', id));
  },
  /**
   * Solo sezioni: ogni sezione ha la sua classe (la prima con quella sezione, creata se manca, con lo
   * stesso nome) e ogni bambino sta nella classe della propria sezione. Non fa nulla se è già tutto allineato.
   */
  syncSectionClasses(kids: { id: number; sec: SectionId }[]) {
    let created = false;
    for (const sec of SECTION_IDS) {
      const name = SECTIONS[sec]?.name ?? sec;
      const main = state.classes.find((c) => c.sec === sec);
      if (!main) { classActions.addClass(name, sec); created = true; }
      else if (main.name !== name) classActions.renameClass(main.id, name);
    }
    // Con Supabase i bambini si spostano al giro dopo, quando le classi nuove sono davvero salvate.
    if (created && source === 'admin') return;
    const byTarget = new Map<number, number[]>();
    for (const k of kids) {
      const target = state.classes.find((c) => c.sec === k.sec);
      if (target && !target.kidIds.includes(k.id)) byTarget.set(target.id, [...(byTarget.get(target.id) ?? []), k.id]);
    }
    byTarget.forEach((ids, classId) => classActions.setKids(classId, ids, true));
  },
  addClass(name: string, sec?: SectionId): number {
    const id = Math.max(0, ...state.classes.map((c) => c.id)) + 1;
    setState({ ...state, classes: [...state.classes, { id, name: name.trim(), sec, kidIds: [] }] });
    remote((sb) => sb.from('classes').insert({ id, name: name.trim(), sec: sec ?? null }));
    return id;
  },
  renameClass(id: number, name: string) {
    if (!name.trim()) return;
    setState({ ...state, classes: state.classes.map((c) => (c.id === id ? { ...c, name: name.trim() } : c)) });
    remote((sb) => sb.from('classes').update({ name: name.trim() }).eq('id', id));
  },
  removeClass(id: number) {
    const classCourses = { ...state.classCourses }; delete classCourses[id];
    setState({ ...state, classes: state.classes.filter((c) => c.id !== id), links: state.links.filter((l) => l.classId !== id), classCourses });
    remote((sb) => sb.from('classes').delete().eq('id', id));
  },
  /** Mette (on) o toglie (off) dei bambini da una classe; un bambino sta in una sola classe, quindi viene spostato. */
  setKids(classId: number, kidIds: number[], on: boolean) {
    const classes = state.classes.map((c) => {
      if (c.id === classId) return { ...c, kidIds: on ? [...new Set([...c.kidIds, ...kidIds])] : c.kidIds.filter((k) => !kidIds.includes(k)) };
      return on ? { ...c, kidIds: c.kidIds.filter((k) => !kidIds.includes(k)) } : c;
    });
    setState({ ...state, classes });
    remote(async (sb) => {
      const del = await sb.from('class_kids').delete().in('kid_id', kidIds);
      if (del.error || !on) return del;
      return sb.from('class_kids').insert(kidIds.map((k) => ({ class_id: classId, kid_id: k })));
    });
  },
  /** Associa o toglie una maestra a una classe o a un bambino. */
  setLink(link: TeacherLink, on: boolean) {
    const has = state.links.some((l) => sameLink(l, link));
    if (on === has) return;
    setState({ ...state, links: on ? [...state.links, link] : state.links.filter((l) => !sameLink(l, link)) });
    remote((sb) => {
      if (on) return sb.from('teacher_links').insert({ teacher_id: link.teacherId, class_id: link.classId ?? null, kid_id: link.kidId ?? null });
      let q = sb.from('teacher_links').delete().eq('teacher_id', link.teacherId);
      q = link.classId != null ? q.eq('class_id', link.classId) : q.is('class_id', null);
      q = link.kidId != null ? q.eq('kid_id', link.kidId) : q.is('kid_id', null);
      return q;
    });
  }
};

export function useClasses() {
  const s = useSyncExternalStore((l) => { listeners.add(l); return () => { listeners.delete(l); }; }, () => snapshot, () => snapshot);
  return { ...s.state, teachers: s.teachers, source: s.source, cloudError: s.cloudError, ...classActions };
}

/** Classi da mostrare: con "solo sezioni" una per sezione (quella tenuta allineata), altrimenti tutte. */
export function visibleClasses(s: ClassesState): SchoolClass[] {
  if (s.structure !== 'solo_sezioni') return s.classes;
  return SECTION_IDS.map((sec) => s.classes.find((c) => c.sec === sec)).filter((c): c is SchoolClass => !!c);
}

/** Nome del gruppo di uno slot o di un bambino: classe (solo classi) oppure sezione. */
export function groupName(s: ClassesState, sec: SectionId, classId?: number, kidId?: number): string {
  if (s.structure === 'solo_classi') {
    const c = classId != null ? s.classes.find((x) => x.id === classId) : kidId != null ? classOfKid(s, kidId) : undefined;
    return c?.name ?? '—';
  }
  return SECTIONS[sec]?.name ?? sec;
}

/**
 * Corsi di ogni bambino da usare ovunque (scheda, Panoramica, fatture):
 * per bambino = le sue iscrizioni; per classe = i corsi della classe in cui si trova.
 * Un bambino senza classe (es. famiglia importata "solo corsi") tiene le sue iscrizioni personali.
 */
export function effectiveEnrollments(s: Pick<ClassesState, 'courseLink' | 'classCourses' | 'classes'>, kidIds: number[], perKid: Record<number, number[]>): Record<number, number[]> {
  if (s.courseLink !== 'class') return perKid;
  const out: Record<number, number[]> = {};
  for (const id of kidIds) {
    const c = s.classes.find((x) => x.kidIds.includes(id));
    const list = c ? s.classCourses[c.id] ?? [] : perKid[id] ?? [];
    if (list.length) out[id] = [...list];
  }
  return out;
}

/** Classe di un bambino (se c'è). */
export const classOfKid = (s: ClassesState, kidId: number): SchoolClass | undefined => s.classes.find((c) => c.kidIds.includes(kidId));

/** Bambini seguiti da una maestra, secondo il modo scelto in Impostazioni. */
export function kidsOfTeacher(s: ClassesState, teacherId: string): number[] {
  const mine = s.links.filter((l) => l.teacherId === teacherId);
  if (s.mode === 'kid') return [...new Set(mine.flatMap((l) => (l.kidId != null ? [l.kidId] : [])))];
  const ids = new Set(mine.flatMap((l) => (l.classId != null ? [l.classId] : [])));
  return [...new Set(s.classes.filter((c) => ids.has(c.id)).flatMap((c) => c.kidIds))];
}

/** Classi di una maestra: quelle associate (per classe) o quelle dei suoi bambini (per bambino). */
export function classesOfTeacher(s: ClassesState, teacherId: string): SchoolClass[] {
  if (s.mode === 'class') {
    const ids = new Set(s.links.filter((l) => l.teacherId === teacherId && l.classId != null).map((l) => l.classId));
    return visibleClasses(s).filter((c) => ids.has(c.id));
  }
  const kids = new Set(kidsOfTeacher(s, teacherId));
  return visibleClasses(s).filter((c) => c.kidIds.some((k) => kids.has(k)));
}

/** Maestre di un bambino (per mostrarle alla famiglia o in segreteria). */
export function teachersOfKid(s: ClassesState, kidId: number): string[] {
  const cls = classOfKid(s, kidId);
  return [...new Set(s.links.filter((l) => (s.mode === 'kid' ? l.kidId === kidId : cls && l.classId === cls.id)).map((l) => l.teacherId))];
}

/** Nella demo senza server, quale maestra sta usando NestIN (vista Insegnante): solo in memoria. */
let meTeacher = DEMO_TEACHERS[0].id;
export const loadMeTeacher = (): string => meTeacher;
export const saveMeTeacher = (id: string) => { meTeacher = id; };
