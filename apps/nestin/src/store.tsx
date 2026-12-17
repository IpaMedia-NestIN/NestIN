import { createContext, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  INITIAL_COURSES, INITIAL_ENROLLMENTS, INITIAL_PAYERS, useSchoolBilling,
  type Course, type Payer, type SchoolBilling,
  COSTI_DEFAULT, DEMO_DATE_SHORT, INITIAL_ABSENCES_MON, INITIAL_DIARY, INITIAL_DIARY_FLAGS, INITIAL_KIDS, INITIAL_NOTICES, INITIAL_PAY, MEAL_COST_DEFAULT,
  type DiaryEntry, type DiaryFlags, type Kid, type Notice, type NoticeTarget, type PayStatus
} from '@nestin/shared';
import { SECTION_IDS, classActions, effectiveEnrollments, kidsOfTeacher, loadMeTeacher, useClasses, useTeacherOwnKids, type CourseLink, etaDa, billState as billStateOf, buildNotice, invoiceFromNotice, noticeKey, realToday, supabase, useCloud, useIssuedInvoices, usePaymentNotices, type BillState, type Invoice, type PaymentNotice } from '@nestin/shared';
import type { ImportedInvoice } from './importXml';
import { useCloudCatalog, type CloudCatalog } from './cloudSync';
import { usePerms, type PermKey } from './permissions';
import { opsWrite, todayRome, useOpsCloud, type NoticeAsk, type OpsData } from './opsSync';
import { demoAttendanceToday, markAttendance, useDemoAttendanceVersion } from './attendance';
import { useBillingExtras, type ExtraDraft } from './extrasSync';
import { billLines as billLinesOf, type BillingExtra, type MonthRange } from '@nestin/shared';

export type Role = 'segreteria' | 'maestra';

/** Campi dell'anagrafica che si inseriscono o modificano dalla pagina Bambini. */
export interface KidDraft {
  id?: number;
  name: string;
  sec: Kid['sec'];
  nascita?: string;
  /** Codice fiscale del bambino */
  cf?: string;
  nota: string;
  contatto: string;
  contatto2?: string;
  email?: string;
  email2?: string;
  delega: string;
  soloCorsi?: boolean;
  /** Stessa famiglia di un fratello (codice NestApp condiviso); null = famiglia propria */
  familyId?: number | null;
  /** Intestatario della fattura (genitore). Se omesso resta quello di prima. */
  payer?: Payer;
}

const nowIngresso = (): string =>
  new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date());

interface Store {
  role: Role;
  setRole: (r: Role) => void;
  /** L'utente corrente vede questa sezione? (permessi del ruolo + moduli accesi) */
  can: (key: PermKey) => boolean;
  kids: Kid[];
  /** Rilegge da Supabase bambini, corsi e intestatari (es. dopo una cancellazione fatta dal server). */
  reloadAll: () => Promise<void>;
  togglePresent: (id: number) => void;
  /** Segna presenti (oggi) i bambini indicati che non lo sono ancora. */
  allPresent: (ids: number[]) => void;
  /** Vecchio stato rette (fee_status): non più usato dalle pagine, resta per compatibilità. */
  pay: Record<number, PayStatus>;
  attGen: boolean;
  genAtt: () => void;
  absMon: Record<number, boolean>;
  toggleAbsMon: (id: number) => void;
  costoPasto: string;
  setCostoPasto: (v: string) => void;
  costi: typeof COSTI_DEFAULT;
  setCosto: (k: keyof typeof COSTI_DEFAULT, v: string) => void;
  notices: Notice[];
  sendNotice: (title: string, body: string, target: NoticeTarget, ask?: NoticeAsk) => void;
  deleteNotice: (id: number) => void;
  diary: Record<number, DiaryEntry[]>;
  addDiary: (kidId: number, text: string) => void;
  diaryFlags: Record<number, DiaryFlags>;
  toggleDiaryFlag: (kidId: number, flag: keyof DiaryFlags) => void;
  courses: Course[];
  /** Salva un corso del listino: restituisce il messaggio d'errore, o null se è salvato. */
  saveCourse: (c: Course) => Promise<string | null>;
  removeCourse: (id: number) => void;
  /** Corsi di ogni bambino da usare ovunque: iscrizioni personali o corsi della classe (Impostazioni). */
  enrollments: Record<number, number[]>;
  /** Iscrizioni spuntate bambino per bambino (restano salvate anche con i corsi per classe). */
  kidEnrollments: Record<number, number[]>;
  /** Come si collegano i corsi: al bambino o alla classe */
  courseLink: CourseLink;
  toggleEnroll: (kidId: number, courseId: number) => void;
  /** Assegna (on) o toglie (off) in un colpo solo uno o più corsi a uno o più bambini */
  setEnroll: (kidIds: number[], courseIds: number[], on: boolean) => void;
  /** Rimpiazza i corsi di un bambino con quelli indicati */
  replaceEnroll: (kidId: number, courseIds: number[]) => void;
  payers: Record<number, Payer>;
  school: SchoolBilling;
  setSchool: (s: SchoolBilling) => void;
  /** Fatture emesse per mese (AAAA-MM → fatture) */
  invoices: Record<string, Invoice[]>;
  /** Avvisi di pagamento (chiave AAAA-MM:idBambino) */
  payNotices: Record<string, PaymentNotice>;
  /** Da avvisare / avviso inviato / pagato / fattura emessa */
  billState: (monthKey: string, kidId: number) => BillState;
  /** Crea e pubblica gli avvisi del mese (la famiglia li vede in NestApp se Rette è visibile). Errore in italiano o null. */
  createNotices: (monthKey: string, kidIds: number[]) => Promise<string | null>;
  /** Segna pagati con la data dell'incasso, oppure (null) torna ad avviso inviato */
  setNoticesPaid: (monthKey: string, kidIds: number[], paidOn: string | null) => Promise<string | null>;
  removeNotices: (monthKey: string, kidIds: number[]) => Promise<string | null>;
  remindNotices: (monthKey: string, kidIds: number[]) => Promise<string | null>;
  /** Emette le fatture solo per gli avvisi pagati, numerandole di seguito, con data `date` (AAAA-MM-GG). */
  issueInvoices: (monthKey: string, kidIds: number[], date: string) => Promise<string | null>;
  /** Ultima data fattura usata nell'anno ('' se nessuna): le nuove non possono avere data precedente */
  lastInvoiceDate: (year: number) => string;
  /** Fatture del mese emesse oggi che sono le ultime numerate: si possono annullare */
  cancelableInvoices: (monthKey: string) => Invoice[];
  cancelInvoices: (monthKey: string) => Promise<string | null>;
  /** Righe dell'avviso/fattura del mese per un bambino (retta e corsi, tranche, prestazioni una tantum) */
  billLines: (monthKey: string, kidId: number) => ReturnType<typeof billLinesOf>;
  /** Prestazioni una tantum (gruppo) e voci manuali (un bambino), negli avvisi e nelle fatture del mese di competenza */
  extras: BillingExtra[];
  saveExtra: (d: ExtraDraft) => Promise<number | null>;
  removeExtra: (id: number) => Promise<void>;
  /** Pagamenti in tranche: mesi pagati insieme con un solo avviso e una sola fattura, per bambino */
  plans: Record<number, MonthRange[]>;
  setPlan: (kidId: number, ranges: MonthRange[]) => Promise<void>;
  /** Crea famiglia, bambino e prestazioni da una fattura XML del gestionale (salvati su Supabase) */
  importInvoice: (data: ImportedInvoice) => Promise<{ kid: Kid; courses: Course[]; existing: boolean }>;
  importedKidIds: number[];
  removeImported: (kidId: number) => Promise<void>;
  /** Solo Amministratore: sposta un bambino in un'altra sezione della scuola. Errore in italiano, oppure null. */
  moveKid: (kidId: number, sec: Kid['sec']) => Promise<string | null>;
  /** Nuovo bambino (senza id) o modifica dell'anagrafica. Serve il permesso "Inserire e modificare bambini". */
  saveKid: (draft: KidDraft) => Promise<{ id: number } | { error: string }>;
  /** Problema di collegamento con Supabase (null se tutto ok) */
  syncError: string | null;
}

const Ctx = createContext<Store | null>(null);

export function useStore(): Store {
  const c = useContext(Ctx);
  if (!c) throw new Error('StoreProvider mancante');
  return c;
}

/** Con l'accesso i dati arrivano da Supabase; nella demo senza server sono in memoria (ricaricando si riparte dai dati finti). Nel browser non si salva niente. */
export function StoreProvider({ children }: { children: ReactNode }) {
  const [demoRole, setRole] = useState<Role>('segreteria');
  /** Con l'accesso il ruolo lo decide l'account (Amministratore/Insegnante); nella demo senza accesso si sceglie dal menu. */
  const cloud = useCloud();
  const role: Role = cloud.role === 'staff' ? (cloud.staffRole === 'admin' ? 'segreteria' : 'maestra') : demoRole;
  const { canRole } = usePerms();
  const can = (key: PermKey) => canRole(role, key);
  const [kids, setKids] = useState<Kid[]>(INITIAL_KIDS);
  const [pay, setPay] = useState(INITIAL_PAY);
  const [, setReminded] = useState<Record<number, boolean>>({});
  const [attGen, setAttGen] = useState(false);
  const [absMon, setAbsMon] = useState(INITIAL_ABSENCES_MON);
  const [costoPasto, setCostoPasto] = useState(MEAL_COST_DEFAULT);
  const [costi, setCosti] = useState(COSTI_DEFAULT);
  /** Con l'accesso solo le comunicazioni vere (Supabase); quelle di esempio solo nella demo senza accesso. */
  const [notices, setNotices] = useState<Notice[]>([]);
  const [diary, setDiary] = useState(INITIAL_DIARY);
  const [diaryFlags, setDiaryFlags] = useState(INITIAL_DIARY_FLAGS);
  const [courses, setCourses] = useState<Course[]>(INITIAL_COURSES);
  const [kidEnrollments, setEnrollments] = useState<Record<number, number[]>>(INITIAL_ENROLLMENTS);
  /** Con "corsi per classe" ogni bambino ha i corsi della sua classe; altrimenti le sue iscrizioni. */
  const cls = useClasses();
  const enrollments = useMemo(
    () => effectiveEnrollments(cls, kids.map((k) => k.id), kidEnrollments),
    [cls.courseLink, cls.classCourses, cls.classes, kids, kidEnrollments] // eslint-disable-line react-hooks/exhaustive-deps
  );
  const [payers, setPayers] = useState<Record<number, Payer>>(INITIAL_PAYERS);
  /** Dati di chi emette le fatture: su Supabase, condivisi con NestApp. */
  const billing = cloud.role === 'staff' && can('fatturazione');
  const { school, setSchool } = useSchoolBilling(billing);
  /** Fatture emesse: condivise con NestApp (vedi useIssuedInvoices), sopravvivono al ricaricamento. */
  const { invoices, save: setInvoices, syncError: invError } = useIssuedInvoices(billing);
  /** Avvisi di pagamento: li legge chi ha Fatturazione o Rette (stesse regole RLS). */
  const { extras, plans, saveExtra, removeExtra, setPlan, error: extrasError } = useBillingExtras(billing);
  const pn = usePaymentNotices(cloud.role === 'staff' && (can('fatturazione') || can('rette')));
  const [catError, setCatError] = useState<string | null>(null);
  const [opsError, setOpsError] = useState<string | null>(null);
  /** Presenze di oggi da Supabase (null = demo in memoria: valgono quelle dentro `kids`). */
  const [att, setAtt] = useState<OpsData['attendance'] | null>(null);
  const applyOps = (d: OpsData | null) => {
    if (!d) { setAtt(null); setNotices(INITIAL_NOTICES); return; }
    setAtt(d.attendance); setDiary(d.diary); setDiaryFlags(d.diaryFlags); setAbsMon(d.absMon);
    setPay(d.pay); setReminded(d.reminded); setNotices(d.notices);
    if (d.costoPasto !== undefined) setCostoPasto(d.costoPasto);
    if (d.costi) setCosti(d.costi);
    if (d.attGen !== undefined) setAttGen(d.attGen);
  };
  /** Personale collegato: presenze, diario, pasti, rette, comunicazioni e costi stanno su Supabase. */
  const live = useOpsCloud(applyOps, setOpsError);
  /** Scrive su Supabase; se non riesce lo dice (la rilettura in tempo reale riallinea lo schermo). */
  const save = (write: () => PromiseLike<{ error: unknown }>, what: string) => {
    if (!live) return;
    Promise.resolve(write()).then((r) => setOpsError(r.error ? `Non sono riuscito a salvare ${what} su Supabase: forse il tuo ruolo non ha questa sezione.` : null),
      () => setOpsError(`Non sono riuscito a salvare ${what} su Supabase: riprova.`));
  };
  /** Costo pasto e costi mensili: si salvano mezzo secondo dopo l'ultima modifica. */
  const debounce = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const saveLater = (key: 'meal_cost' | 'costs', section: string, value: unknown) => {
    if (!live) return;
    clearTimeout(debounce.current[key]);
    debounce.current[key] = setTimeout(() => save(() => opsWrite.setting(key, section, value), 'il valore'), 500);
  };
  /** Demo senza server: le presenze segnate (anche da Agenda settimanale) stanno in attendance.ts. */
  const demoAttVer = useDemoAttendanceVersion();
  /**
   * «Le maestre vedono solo i propri bambini»: con l'accesso lo fa il database (RLS), qui sotto solo la demo
   * senza server, per mostrare alla maestra di prova la stessa vista.
   */
  const [ownKidsOnly] = useTeacherOwnKids();
  const demoTeacherKids = cloud.role !== 'staff' && role === 'maestra' && ownKidsOnly && !can('fatturazione') && !can('classi') && !can('bambini_modifica')
    ? new Set(kidsOfTeacher(cls, loadMeTeacher()))
    : null;
  const demoKey = demoTeacherKids ? [...demoTeacherKids].join(',') : '';
  const kidsView = useMemo(() => {
    const base = demoTeacherKids ? kids.filter((k) => demoTeacherKids.has(k.id)) : kids;
    if (att) return base.map((k) => ({ ...k, present: att[k.id]?.present ?? false, ingresso: att[k.id]?.ingresso ?? '—' }));
    const d = demoAttendanceToday();
    return base.map((k) => (d[k.id] ? { ...k, present: d[k.id].present, ingresso: d[k.id].ingresso } : k));
  }, [kids, att, demoAttVer, demoKey]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Personale collegato: anagrafica, listino e iscrizioni da Supabase (nel browser non si salva niente). */
  const applyCloud = (c: Partial<CloudCatalog>) => {
    if (c.kids) setKids(c.kids);
    if (c.payers) setPayers(c.payers);
    if (c.courses) setCourses(c.courses);
    if (c.enrollments) setEnrollments(c.enrollments);
  };
  const catalog = useCloudCatalog(courses, kidEnrollments, applyCloud, setCatError, can('corsi') || can('fatturazione'));
  const reloadCatalog = catalog.reload;
  const catalogRef = useRef(catalog);
  catalogRef.current = catalog;
  /** Amministratore collegato: le famiglie importate da XML vanno scritte su Supabase. */
  const cloudAdmin = billing && !!supabase;

  /** Ultimo numero di fattura usato nell'anno (la numerazione riparte a gennaio). */
  const lastSeq = (year: number): number =>
    Math.max(0, ...Object.values(invoices).flat().filter((i) => i.date.startsWith(String(year))).map((i) => i.seq));
  const lastInvoiceDate = (year: number): string =>
    Object.values(invoices).flat().filter((i) => i.date.startsWith(String(year))).map((i) => i.date).sort().pop() ?? '';
  /** Si annullano solo le fatture emesse oggi e solo se dopo di loro non ne è stata numerata nessun'altra. */
  const cancelableInvoices = (monthKey: string): Invoice[] => {
    const today = realToday();
    const mine = (invoices[monthKey] ?? []).filter((i) => i.date === today && i.paidOn);
    if (!mine.length) return [];
    const year = today.slice(0, 4);
    const from = Math.min(...mine.map((i) => i.seq));
    const after = Object.values(invoices).flat().filter((i) => i.date.startsWith(year) && i.seq >= from);
    return after.every((i) => i.monthKey === monthKey && i.date === today && i.paidOn) ? mine : [];
  };
  const stateOf = (monthKey: string, kidId: number) => billStateOf(monthKey, kidId, pn.notices, invoices);

  const value = useMemo<Store>(
    () => ({
      role, setRole, can, kids: kidsView,
      reloadAll: () => reloadCatalog(),
      togglePresent: (id) => {
        if (att) {
          const present = !att[id]?.present;
          const row = { present, ingresso: present ? nowIngresso() : '—' };
          setAtt({ ...att, [id]: row });
          save(() => opsWrite.attendance([{ kid_id: id, ...row }]), 'la presenza');
          return;
        }
        const k = kidsView.find((x) => x.id === id);
        void markAttendance(false, todayRome(), [id], !k?.present, (kid) => cls.classes.find((c) => c.kidIds.includes(kid))?.id ?? null);
      },
      allPresent: (ids) => {
        const want = new Set(ids);
        if (att) {
          const rows = kidsView.filter((k) => want.has(k.id) && !k.present).map((k) => ({ kid_id: k.id, present: true, ingresso: nowIngresso() }));
          if (!rows.length) return;
          setAtt({ ...att, ...Object.fromEntries(rows.map((r) => [r.kid_id, { present: true, ingresso: r.ingresso }])) });
          save(() => opsWrite.attendance(rows), 'le presenze');
          return;
        }
        void markAttendance(false, todayRome(), kidsView.filter((k) => want.has(k.id) && !k.present).map((k) => k.id), true,
          (kid) => cls.classes.find((c) => c.kidIds.includes(kid))?.id ?? null);
      },
      pay,
      attGen, genAtt: () => { setAttGen(true); save(() => opsWrite.setting('attestazioni', 'rette', true), 'le attestazioni'); },
      absMon, toggleAbsMon: (id) => {
        const absent = !absMon[id];
        setAbsMon((a) => ({ ...a, [id]: absent }));
        save(() => opsWrite.mealAbsence(id, absent), "l'assenza");
      },
      costoPasto, setCostoPasto: (v) => { setCostoPasto(v); saveLater('meal_cost', 'pasti', v); },
      costi, setCosto: (k, v) => { const next = { ...costi, [k]: v }; setCosti(next); saveLater('costs', 'economico', next); },
      notices,
      sendNotice: (title, body, target, ask) => {
        if (live) { save(() => opsWrite.notice(title, body, target, ask), 'la comunicazione'); return; }
        setNotices((n) => [{ id: Date.now(), title, body, target, date: DEMO_DATE_SHORT, fresh: true, action: ask?.action, doneLabel: ask?.done, replies: 0 }, ...n]);
      },
      deleteNotice: (id) => {
        if (live) { save(() => opsWrite.noticeDelete(id), 'la cancellazione'); return; }
        setNotices((n) => n.filter((x) => x.id !== id));
      },
      diary,
      addDiary: (kidId, text) => {
        if (live) { save(() => opsWrite.diaryAdd(kidId, text), "l'annotazione"); return; }
        setDiary((d) => ({ ...d, [kidId]: [...(d[kidId] ?? []), { time: '14:30', text }] }));
      },
      diaryFlags,
      toggleDiaryFlag: (kidId, flag) => {
        const cur = diaryFlags[kidId] ?? { cacca: false, nanna: false };
        const next = { ...cur, [flag]: !cur[flag] };
        setDiaryFlags((f) => ({ ...f, [kidId]: next }));
        save(() => opsWrite.diaryFlags(kidId, next), 'il diario');
      },
      courses,
      saveCourse: async (c) => {
        const err = await catalogRef.current.writeCourse(c);
        if (err) return err;
        setCourses((cs) => (cs.some((x) => x.id === c.id) ? cs.map((x) => (x.id === c.id ? c : x)) : [...cs, c]));
        return null;
      },
      removeCourse: (id) => {
        setCourses((cs) => cs.filter((c) => c.id !== id));
        setEnrollments((e) => Object.fromEntries(Object.entries(e).map(([k, v]) => [k, v.filter((c) => c !== id)])));
        classActions.forgetCourse(id);
      },
      enrollments,
      kidEnrollments,
      courseLink: cls.courseLink,
      toggleEnroll: (kidId, courseId) =>
        setEnrollments((e) => {
          const cur = e[kidId] ?? [];
          return { ...e, [kidId]: cur.includes(courseId) ? cur.filter((c) => c !== courseId) : [...cur, courseId] };
        }),
      setEnroll: (kidIds, courseIds, on) =>
        setEnrollments((e) => {
          const next = { ...e };
          for (const k of kidIds) {
            const cur = next[k] ?? [];
            next[k] = on ? [...cur, ...courseIds.filter((c) => !cur.includes(c))] : cur.filter((c) => !courseIds.includes(c));
          }
          return next;
        }),
      replaceEnroll: (kidId, courseIds) => setEnrollments((e) => ({ ...e, [kidId]: [...courseIds] })),
      payers,
      school, setSchool,
      invoices,
      payNotices: pn.notices,
      billState: stateOf,
      createNotices: async (monthKey, kidIds) => {
        const sentAt = new Date().toISOString();
        const list = kids.filter((k) => kidIds.includes(k.id) && stateOf(monthKey, k.id) === 'todo')
          .map((k) => buildNotice(monthKey, k, enrollments[k.id] ?? [], courses, payers[k.id], school, sentAt, { extras, ranges: plans[k.id] }))
          .filter((n) => n.total > 0);
        return pn.create(list);
      },
      setNoticesPaid: (monthKey, kidIds, paidOn) =>
        pn.setPaid(monthKey, kidIds.filter((id) => { const st = stateOf(monthKey, id); return paidOn ? st === 'sent' : st === 'paid'; }), paidOn),
      removeNotices: (monthKey, kidIds) => pn.remove(monthKey, kidIds.filter((id) => stateOf(monthKey, id) === 'sent')),
      remindNotices: (monthKey, kidIds) => pn.remind(monthKey, kidIds.filter((id) => stateOf(monthKey, id) === 'sent')),
      issueInvoices: async (monthKey, kidIds, date) => {
        const year = Number(date.slice(0, 4));
        const last = lastInvoiceDate(year);
        if (last && date < last) return `La data della fattura non può essere prima dell'ultima emessa (${last.split('-').reverse().join('/')}): la numerazione deve seguire le date.`;
        const paid = kids.filter((k) => kidIds.includes(k.id) && stateOf(monthKey, k.id) === 'paid')
          .map((k) => pn.notices[noticeKey(monthKey, k.id)]).filter(Boolean);
        if (!paid.length) return 'Nessuna famiglia selezionata ha pagato: la fattura si emette solo dopo l\'incasso.';
        const first = Math.max(lastSeq(year) + 1, school.firstNumber || 1);
        // Intestatario aggiornato: se il genitore è stato inserito dopo l'avviso, in fattura va quello attuale
        const batch = paid.map((n, i) => invoiceFromNotice(payers[n.kidId]?.name?.trim() ? { ...n, payer: payers[n.kidId] } : n, first + i, school, date));
        return setInvoices((inv) => {
          const have = new Set((inv[monthKey] ?? []).map((i) => i.kidId));
          const add = batch.filter((b) => !have.has(b.kidId));
          return add.length ? { ...inv, [monthKey]: [...(inv[monthKey] ?? []), ...add] } : inv;
        });
      },
      lastInvoiceDate,
      cancelableInvoices,
      cancelInvoices: async (monthKey) => {
        const drop = new Set(cancelableInvoices(monthKey).map((i) => i.kidId));
        if (!drop.size) return 'Si possono annullare solo le fatture emesse oggi, se sono le ultime numerate.';
        return setInvoices((inv) => {
          const left = (inv[monthKey] ?? []).filter((i) => !drop.has(i.kidId));
          const next = { ...inv, [monthKey]: left };
          if (!left.length) delete next[monthKey];
          return next;
        });
      },
      billLines: (monthKey, kidId) => {
        const k = kids.find((x) => x.id === kidId);
        return k ? billLinesOf(monthKey, k, enrollments[kidId] ?? [], courses, school, { extras, ranges: plans[kidId] })
          : { lines: [], esente: 0, bollo: 0, total: 0, monthLabel: monthKey };
      },
      extras, saveExtra, removeExtra, plans, setPlan,
      importedKidIds: kids.filter((k) => k.importato).map((k) => k.id),
      importInvoice: async (data) => {
        const norm = (s: string) => s.trim().toLowerCase();
        // Prestazioni: riusa quelle del listino con lo stesso nome, altrimenti le crea.
        let nextCourseId = Math.max(1000, ...courses.map((c) => c.id)) + 1;
        const newCourses: Course[] = [];
        const used: Course[] = data.services.map((s) => {
          const found = [...courses, ...newCourses].find((c) => norm(c.name) === norm(s.name));
          if (found) return found;
          const c: Course = { id: nextCourseId++, name: s.name, price: s.price, hours: 1, desc: `Importato dalla fattura ${data.numero}` };
          newCourses.push(c);
          return c;
        });
        const courseIds = used.map((c) => c.id);
        const same = Object.entries(payers).find(([, p]) => p.cf && p.cf.toUpperCase() === data.payer.cf.toUpperCase());
        const existingKid = same ? kids.find((k) => k.id === Number(same[0])) : undefined;
        const kid: Kid = existingKid ? { ...existingKid } : {
          id: Math.max(1000, ...kids.map((k) => k.id)) + 1, sec: SECTION_IDS[SECTION_IDS.length - 1], name: data.payer.name, eta: '—',
          nota: '', contatto: data.payer.name, delega: '—', present: false, ingresso: '—', soloCorsi: true, importato: true
        };
        const enr = [...new Set([...(kidEnrollments[kid.id] ?? []), ...courseIds])];
        if (cloudAdmin) {
          // Tutto su Supabase: famiglia (intestatario), bambino, prestazioni, iscrizioni; poi si rilegge.
          const sb = supabase!;
          if (newCourses.length) {
            const r = await sb.from('courses').upsert(newCourses.map((c) => ({ id: c.id, name: c.name, price: c.price, hours: c.hours, descr: c.desc })));
            if (r.error) throw new Error('Non sono riuscito a salvare la prestazione su Supabase: riprova.');
          }
          if (!existingKid) {
            const f = await sb.from('families').insert({ payer: data.payer }).select('id').single();
            if (f.error) throw new Error('Non sono riuscito a salvare la famiglia su Supabase: riprova.');
            const { id: _id, sec, name, present: _p, ingresso: _i, familyId: _f, ...info } = kid;
            const k = await sb.from('kids').insert({ sec, name, family_id: f.data.id, info }).select('id').single();
            if (k.error) throw new Error('Non sono riuscito a salvare il bambino su Supabase: riprova.');
            kid.id = k.data.id;
          }
          const e = await sb.from('enrollments').upsert(courseIds.map((c) => ({ kid_id: kid.id, course_id: c })), { ignoreDuplicates: true });
          if (e.error) throw new Error('Non sono riuscito a salvare le iscrizioni su Supabase: riprova.');
          await reloadCatalog();
          return { kid, courses: used, existing: !!existingKid };
        }
        // Demo senza server: solo in memoria.
        setCourses((cs) => [...cs, ...newCourses]);
        setEnrollments((e) => ({ ...e, [kid.id]: enr }));
        if (!existingKid) { setKids((ks) => [...ks, kid]); setPayers((ps) => ({ ...ps, [kid.id]: data.payer })); }
        return { kid, courses: used, existing: !!existingKid };
      },
      removeImported: async (kidId) => {
        if (cloudAdmin) {
          const sb = supabase!;
          const k = await sb.from('kids').select('family_id').eq('id', kidId).maybeSingle();
          const del = await sb.from('kids').delete().eq('id', kidId);
          if (del.error) { setCatError('Non sono riuscito a rimuovere la famiglia da Supabase: riprova.'); return; }
          // La famiglia creata dall'import se ne va con il suo unico bambino.
          const fam = k.data?.family_id;
          if (fam != null) {
            const others = await sb.from('kids').select('id').eq('family_id', fam);
            if (!others.error && !others.data.length) await sb.from('families').delete().eq('id', fam);
          }
          await reloadCatalog();
          return;
        }
        setKids((ks) => ks.filter((k) => k.id !== kidId));
        setEnrollments((e) => { const n = { ...e }; delete n[kidId]; return n; });
      },
      moveKid: async (kidId, sec) => {
        const prev = kids.find((k) => k.id === kidId)?.sec;
        setKids((ks) => ks.map((k) => (k.id === kidId ? { ...k, sec } : k)));
        if (cloud.role !== 'staff' || !supabase) return null;
        const { data, error } = await supabase.from('kids').update({ sec }).eq('id', kidId).select('id');
        if (error || !data?.length) {
          if (prev) setKids((ks) => ks.map((k) => (k.id === kidId ? { ...k, sec: prev } : k)));
          return 'Non sono riuscito a spostare il bambino: serve il permesso "Inserire e modificare bambini".';
        }
        await reloadCatalog();
        return null;
      },
      saveKid: async (d) => {
        const name = d.name.trim().replace(/\s+/g, ' ');
        if (!name) return { error: 'Scrivete nome e cognome del bambino.' };
        if (!can('bambini_modifica')) return { error: 'Il vostro ruolo non ha il permesso di inserire o modificare i bambini.' };
        const prev = d.id != null ? kids.find((k) => k.id === d.id) : undefined;
        const eta = d.nascita ? etaDa(d.nascita) : prev?.eta ?? '—';
        const fields = {
          nascita: d.nascita || undefined, cf: d.cf?.trim().toUpperCase().replace(/\s+/g, '') || undefined, nota: d.nota.trim(), contatto: d.contatto.trim(), contatto2: d.contatto2?.trim() || undefined,
          email: d.email?.trim().toLowerCase() || undefined, email2: d.email2?.trim().toLowerCase() || undefined,
          delega: d.delega.trim() || '—', soloCorsi: d.soloCorsi || undefined, eta
        };
        const merged: Kid = prev
          ? { ...prev, ...fields, name, sec: d.sec, familyId: d.familyId === undefined ? prev.familyId : d.familyId }
          : { id: 0, present: false, ingresso: '—', ...fields, name, sec: d.sec, familyId: d.familyId ?? null };
        if (cloud.role === 'staff' && supabase) {
          const { id: _id, sec, name: _n, present: _p, ingresso: _i, familyId, ...info } = merged;
          const payer = d.payer;
          const row: Record<string, unknown> = { sec, name, info: JSON.parse(JSON.stringify(info)) };
          if (d.familyId !== undefined) row.family_id = familyId ?? null;
          const res = prev
            ? await supabase.from('kids').update(row).eq('id', prev.id).select('id')
            : await supabase.from('kids').insert(row).select('id');
          if (res.error || !res.data?.length) {
            return { error: res.error?.code === '23502'
              ? 'Il database non è ancora aggiornato per i bambini nuovi: va eseguito l’aggiornamento SQL di Supabase.'
              : 'Non sono riuscito a salvare il bambino su Supabase: controllate il permesso "Inserire e modificare bambini" e riprovate.' };
          }
          const id = res.data[0].id as number;
          // L'intestatario sta in kid_payers, che leggono e scrivono solo quelli con Fatturazione.
          if (payer && can('fatturazione')) {
            const pr = await supabase.from('kid_payers').upsert({ kid_id: id, payer: JSON.parse(JSON.stringify(payer)), updated_at: new Date().toISOString() });
            if (pr.error) return { error: 'Bambino salvato, ma non sono riuscito a salvare l’intestatario fattura: riprovate.' };
            setPayers((ps) => ({ ...ps, [id]: payer }));
          }
          setKids((ks) => (prev ? ks.map((k) => (k.id === id ? { ...merged, id } : k)) : [...ks, { ...merged, id }]));
          if (cloudAdmin) await reloadCatalog();
          return { id };
        }
        // Demo senza server: solo in memoria.
        const id = prev?.id ?? Math.max(0, ...kids.map((k) => k.id)) + 1;
        if (d.payer) { const p = d.payer; setPayers((ps) => ({ ...ps, [id]: p })); }
        setKids((ks) => (prev ? ks.map((k) => (k.id === id ? { ...merged, id } : k)) : [...ks, { ...merged, id }]));
        return { id };
      },
      syncError: invError ?? extrasError ?? pn.syncError ?? catError ?? opsError
    }),
    [role, canRole, kids, kidsView, att, live, pay, attGen, absMon, costoPasto, costi, notices, diary, diaryFlags, courses, enrollments, kidEnrollments, cls.courseLink, payers, school, invoices, invError, pn.notices, pn.syncError, catError, opsError, cloudAdmin, cloud.role, extras, plans, extrasError, cls.classes]
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
