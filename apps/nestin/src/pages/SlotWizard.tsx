import { useMemo, useState } from 'react';
import {
  meetingsToday, SECTION_IDS, classesOfTeacher, groupWord, fmtDate, kidsOfTeacher, overlaps, planSlots,
  type ClassesState, type Kid, type MeetingSlot, type SlotDraft
} from '@nestin/shared';

const WEEKDAYS = ['Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab', 'Dom'];
const WEEKDAYS_LONG = ['lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì', 'sabato', 'domenica'];
const DURATIONS = [10, 15, 20, 30, 45];
const GAPS = [0, 5, 10];
/** Slot in più oltre ai bambini (-1 = tutti gli orari della disponibilità). */
const EXTRAS = [0, 2, 5, -1];
type Range = { from: string; to: string };
const STEPS = ['Giorni', 'Orari', 'Durata', 'Per chi', 'Riepilogo'];

const iso = (y: number, m: number, d: number) => `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
/** 0 = lunedì … 6 = domenica */
const weekday = (y: number, m: number, d: number) => (new Date(Date.UTC(y, m, d)).getUTCDay() + 6) % 7;
const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
const monthLabel = (y: number, m: number) =>
  new Date(Date.UTC(y, m, 1)).toLocaleDateString('it-IT', { month: 'long', year: 'numeric', timeZone: 'UTC' });

/** Calendario del mese: si toccano i giorni in cui la maestra è disponibile. */
function DayPicker({ dates, setDates }: { dates: string[]; setDates: (d: string[]) => void }) {
  /** Con i dati su Supabase la data vera, nella demo la data di esempio. */
  const TODAY = meetingsToday();
  const [ym, setYm] = useState(() => { const [y, m] = TODAY.split('-').map(Number); return { y, m: m - 1 }; });
  const { y, m } = ym;
  const n = daysIn(y, m);
  const lead = weekday(y, m, 1);
  const open = (d: number) => iso(y, m, d) > TODAY;
  const toggle = (day: string) => setDates(dates.includes(day) ? dates.filter((x) => x !== day) : [...dates, day].sort());
  const shift = (k: number) => setYm(({ y, m }) => { const t = y * 12 + m + k; return { y: Math.floor(t / 12), m: t % 12 }; });
  /** Tutti i (lunedì, martedì…) ancora disponibili del mese, oppure li toglie se c'erano già tutti. */
  const byWeekday = (wd: number) => {
    const all = Array.from({ length: n }, (_, i) => i + 1).filter((d) => weekday(y, m, d) === wd && open(d)).map((d) => iso(y, m, d));
    const every = all.length > 0 && all.every((d) => dates.includes(d));
    setDates(every ? dates.filter((d) => !all.includes(d)) : [...new Set([...dates, ...all])].sort());
  };
  return (
    <div className="stack" style={{ gap: 10 }}>
      <div className="cal-nav">
        <button type="button" className="cal-arrow" onClick={() => shift(-1)} aria-label="Mese precedente" title="Mese precedente"><span aria-hidden="true">‹</span></button>
        <strong className="cal-month" aria-live="polite">{monthLabel(y, m)}</strong>
        <button type="button" className="cal-arrow" onClick={() => shift(1)} aria-label="Mese successivo" title="Mese successivo"><span aria-hidden="true">›</span></button>
      </div>
      <div className="cal">
        {WEEKDAYS.map((w, i) => (
          <button type="button" key={w} className="cal-head" title={`Tutti i ${WEEKDAYS_LONG[i]} del mese`} onClick={() => byWeekday(i)}>{w}</button>
        ))}
        {Array.from({ length: lead }, (_, i) => <span key={`e${i}`} />)}
        {Array.from({ length: n }, (_, i) => {
          const d = i + 1;
          const day = iso(y, m, d);
          const on = dates.includes(day);
          return (
            <button type="button" key={day} disabled={!open(d)} aria-pressed={on}
              className={`cal-day${on ? ' on' : ''}${weekday(y, m, d) >= 5 ? ' we' : ''}`} onClick={() => toggle(day)}>{d}</button>
          );
        })}
      </div>
      <div className="small muted">Tocca i giorni, oppure il nome del giorno in alto per prenderli tutti nel mese (es. tutti i martedì).</div>
      {dates.length > 0 && (
        <div className="row wrap" style={{ gap: 6 }}>
          {dates.map((d) => (
            <button type="button" key={d} className="chip on" style={{ minHeight: 36, padding: '0 12px' }} onClick={() => toggle(d)} title="Togli">
              {fmtDate(d)} ✕
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Ranges({ ranges, setRanges }: { ranges: Range[]; setRanges: (r: Range[]) => void }) {
  return (
    <div className="stack" style={{ gap: 8 }}>
      {ranges.map((r, i) => (
        <div key={i} className="row wrap" style={{ gap: 8, alignItems: 'end' }}>
          <label className="label">Dalle<input className="input" type="time" value={r.from}
            onChange={(e) => setRanges(ranges.map((x, j) => (j === i ? { ...x, from: e.target.value } : x)))} /></label>
          <label className="label">Alle<input className="input" type="time" value={r.to}
            onChange={(e) => setRanges(ranges.map((x, j) => (j === i ? { ...x, to: e.target.value } : x)))} /></label>
          {ranges.length > 1 && <button type="button" className="btn ghost" onClick={() => setRanges(ranges.filter((_, j) => j !== i))}>Togli</button>}
        </div>
      ))}
      <div><button type="button" className="btn outline" onClick={() => setRanges([...ranges, { from: '14:00', to: '15:00' }])}>+ Aggiungi un’altra fascia</button></div>
    </div>
  );
}

/** Orari diversi per ogni giorno scelto: si parte dagli orari comuni e si cambia solo dove serve. */
function DayRanges({ dates, common, perDate, setPerDate }: {
  dates: string[]; common: Range[]; perDate: Record<string, Range[]>; setPerDate: (p: Record<string, Range[]>) => void;
}) {
  return (
    <div className="stack" style={{ gap: 12 }}>
      {dates.map((d) => (
        <div key={d} className="stack" style={{ gap: 6, paddingBottom: 10, borderBottom: '1px solid var(--line-soft)' }}>
          <strong style={{ textTransform: 'capitalize' }}>{fmtDate(d)}</strong>
          <Ranges ranges={perDate[d] ?? common} setRanges={(r) => setPerDate({ ...perDate, [d]: r })} />
        </div>
      ))}
    </div>
  );
}

function Duration({ mins, setMins, gap, setGap }: { mins: number; setMins: (n: number) => void; gap: number; setGap: (n: number) => void }) {
  return (
    <div className="stack" style={{ gap: 10 }}>
      <div className="label">Durata di ogni colloquio</div>
      <div className="row wrap" style={{ gap: 8 }}>
        {DURATIONS.map((d) => <button type="button" key={d} className={`chip${mins === d ? ' on' : ''}`} onClick={() => setMins(d)}>{d} min</button>)}
        <label className="row" style={{ gap: 6 }}>
          <span className="small muted">Altro</span>
          <input className="input" style={{ width: 90 }} type="number" min={5} step={5} value={mins} onChange={(e) => setMins(Math.max(5, Number(e.target.value) || 0))} />
        </label>
      </div>
      <div className="label">Pausa tra un colloquio e l’altro</div>
      <div className="row wrap" style={{ gap: 8 }}>
        {GAPS.map((g) => <button type="button" key={g} className={`chip${gap === g ? ' on' : ''}`} onClick={() => setGap(g)}>{g === 0 ? 'Nessuna' : `${g} min`}</button>)}
      </div>
    </div>
  );
}

interface Props {
  teacherId: string;
  teacherName: string;
  cls: ClassesState;
  kids: Kid[];
  existing: MeetingSlot[];
  onCreate: (drafts: SlotDraft[]) => Promise<{ saved: number; error?: string }>;
}

/**
 * Generazione automatica degli slot di colloquio: giorni dal calendario, fasce orarie,
 * durata (e pausa), poi per una classe o per tutti i bambini assegnati alla maestra.
 * "Guidata" = un passo alla volta; "Veloce" = tutto su una schermata.
 */
export function SlotWizard({ teacherId, teacherName, cls, kids, existing, onCreate }: Props) {
  const [guided, setGuided] = useState(true);
  const [step, setStep] = useState(0);
  const [dates, setDates] = useState<string[]>([]);
  const [ranges, setRanges] = useState<Range[]>([{ from: '16:30', to: '18:00' }]);
  /** Orari diversi giorno per giorno (es. martedì dalle 13, giovedì dalle 16:30). */
  const [byDay, setByDay] = useState(false);
  const [perDateAll, setPerDate] = useState<Record<string, Range[]>>({});
  const [extra, setExtra] = useState(0);
  const [mins, setMins] = useState(20);
  const [gap, setGap] = useState(0);
  const myClasses = classesOfTeacher(cls, teacherId);
  const myKids = kidsOfTeacher(cls, teacherId);
  const [target, setTarget] = useState<string>('');
  const [done, setDone] = useState<{ text: string; tone: 'ok' | 'warn' | 'bad' } | null>(null);
  const [busy, setBusy] = useState(false);
  const tgt = target || (myClasses[0] ? `class:${myClasses[0].id}` : 'kids');

  const perDate = byDay ? perDateAll : undefined;
  const plan = useMemo(() => planSlots({ dates, ranges, mins, gap, perDate }), [dates, ranges, mins, gap, perDate]);
  /** Colloqui possibili nel giorno più corto (0 = una fascia non basta per un colloquio). */
  const perDay = useMemo(() => {
    const days = byDay && dates.length ? dates : ['x'];
    return Math.min(...days.map((d) => planSlots({ dates: [d], ranges, mins, gap, perDate }).length));
  }, [byDay, dates, ranges, mins, gap, perDate]);
  const mine = existing.filter((s) => s.teacherId === teacherId);
  /** Orari della disponibilità ancora liberi per questa maestra. */
  const free = plan.filter((p) => !mine.some((s) => overlaps({ ...p, mins }, s)));
  const skipped = plan.length - free.length;

  const targetClass = tgt.startsWith('class:') ? cls.classes.find((c) => c.id === Number(tgt.slice(6))) : undefined;
  const targetKids = targetClass ? targetClass.kidIds : myKids;
  const firstKid = kids.find((k) => targetKids.includes(k.id));
  const sec = targetClass?.sec ?? firstKid?.sec ?? SECTION_IDS[0];
  /**
   * Slot futuri che la maestra ha già per questo stesso gruppo (liberi o prenotati): contano per
   * "uno slot per bambino", così una seconda generazione crea solo quelli che mancano.
   */
  const TODAY = meetingsToday();
  const already = mine.filter((s) => s.date >= TODAY
    && (targetClass ? s.classId === targetClass.id : s.classId == null)).length;
  const missing = Math.max(0, targetKids.length - already);
  /** Regola: uno slot per bambino (più l'eventuale margine). Si usano i primi orari liberi, in ordine di giorno e ora. */
  const wanted = extra < 0 ? free.length : missing + extra;
  const fresh = free.slice(0, wanted);
  const unused = free.length - fresh.length;
  /** Orari liberi che non bastano per uno slot a ogni bambino. */
  const short = extra >= 0 && fresh.length < missing ? missing - fresh.length : 0;
  const targetLabel = targetClass ? `la ${groupWord(cls.structure)} ${targetClass.name}` : `tutti i bambini assegnati a ${teacherName}`;

  const create = async () => {
    if (short > 0 && !window.confirm(
      `Ci sono ${targetKids.length} bambini ma con questi giorni e orari si possono creare solo ${fresh.length} slot: ne mancherebbero ${short}.\n\nCreare comunque i ${fresh.length} slot? (Poi potrai aggiungere altri giorni.)`
    )) return;
    const drafts: SlotDraft[] = fresh.map((p) => ({
      sec, date: p.date, time: p.time, mins, teacherId, teacherName,
      ...(targetClass ? { classId: targetClass.id } : { kidIds: [...myKids] })
    }));
    setBusy(true);
    const r = await onCreate(drafts);
    setBusy(false);
    if (r.error || r.saved < drafts.length) {
      setDone({ tone: 'bad', text: `Creati ${r.saved} slot su ${drafts.length}: ${drafts.length - r.saved} non sono stati salvati. ${r.error ?? ''}`.trim() });
      return;
    }
    const total = already + r.saved;
    const left = Math.max(0, targetKids.length - total);
    setDone(left > 0
      ? { tone: 'warn', text: `Creati ${r.saved} slot per ${targetLabel}. Ora ${teacherName} ha ${total} slot per ${targetKids.length} bambini: ne mancano ancora ${left}. Aggiungi altri giorni o allarga gli orari e crea di nuovo: verranno creati solo quelli che mancano.` }
      : { tone: 'ok', text: `Creati ${r.saved} slot per ${targetLabel}: ora c’è uno slot per ognuno dei ${targetKids.length} bambini${total > targetKids.length ? ` (più ${total - targetKids.length} di margine)` : ''}. Le famiglie li vedono subito in NestApp.` });
    setDates([]); setPerDate({}); setStep(0);
  };

  const issues = [
    !dates.length && 'Scegli almeno un giorno.',
    !perDay && (byDay ? 'In almeno un giorno le fasce orarie sono troppo corte per la durata scelta.' : 'Le fasce orarie sono troppo corte per la durata scelta.'),
    !targetKids.length && 'Non ci sono bambini a cui offrire gli slot: controlla classi e maestre in Classi.',
    targetKids.length > 0 && extra >= 0 && missing + extra === 0 && `${teacherName} ha già uno slot per ognuno dei ${targetKids.length} bambini: non serve crearne altri (scegli “Slot in più” per aggiungere margine).`
  ].filter(Boolean) as string[];
  const stepOk = [dates.length > 0, perDay > 0, mins > 0, targetKids.length > 0, issues.length === 0 && fresh.length > 0];

  const parts = [
    <DayPicker key="d" dates={dates} setDates={setDates} />,
    <div key="o" className="stack" style={{ gap: 8 }}>
      <div className="row wrap" style={{ gap: 6 }}>
        <button type="button" className={`chip${!byDay ? ' on' : ''}`} onClick={() => setByDay(false)}>Stessi orari tutti i giorni</button>
        <button type="button" className={`chip${byDay ? ' on' : ''}`} onClick={() => setByDay(true)} disabled={!dates.length}>Orari diversi per giorno</button>
      </div>
      {byDay && dates.length
        ? <DayRanges dates={dates} common={ranges} perDate={perDateAll} setPerDate={setPerDate} />
        : <Ranges ranges={ranges} setRanges={setRanges} />}
      <div className="small muted">Gli slot partono dall’inizio di ogni fascia e si fermano quando non c’è più spazio per un colloquio intero.</div>
    </div>,
    <div key="t" className="stack" style={{ gap: 8 }}>
      <Duration mins={mins} setMins={setMins} gap={gap} setGap={setGap} />
      <div className="badge info" style={{ alignSelf: 'flex-start' }}>fino a {perDay} colloqui al giorno</div>
      {dates.length > 0 && targetKids.length > 0 && (
        <div className={`badge ${free.length < missing ? 'warn' : 'ok'}`} style={{ alignSelf: 'flex-start', whiteSpace: 'normal' }}>
          Con i giorni e gli orari scelti ci sono {free.length} orari liberi; ne servono {missing} (uno per bambino{already ? `, ${already} slot già creati` : ''}).
        </div>
      )}
    </div>,
    <div key="p" className="stack" style={{ gap: 8 }}>
      {myClasses.map((c) => (
        <label key={c.id} className={`flagchk${tgt === `class:${c.id}` ? ' on' : ''}`}>
          <input type="radio" name="target" checked={tgt === `class:${c.id}`} onChange={() => setTarget(`class:${c.id}`)} />
          Solo la {groupWord(cls.structure)} {c.name} · {c.kidIds.length} bambini
        </label>
      ))}
      <label className={`flagchk${tgt === 'kids' ? ' on' : ''}`}>
        <input type="radio" name="target" checked={tgt === 'kids'} onChange={() => setTarget('kids')} disabled={!myKids.length} />
        Tutti i bambini assegnati a {teacherName} · {myKids.length}
      </label>
      {!myClasses.length && !myKids.length && <div className="small muted">Questa maestra non ha ancora classi o bambini: l’Amministratore li assegna in Classi.</div>}
      <div className="label" style={{ marginTop: 6 }}>Slot in più, oltre a uno per bambino</div>
      <div className="row wrap" style={{ gap: 8 }}>
        {EXTRAS.map((x) => (
          <button type="button" key={x} className={`chip${extra === x ? ' on' : ''}`} onClick={() => setExtra(x)}>
            {x === 0 ? 'Nessuno' : x < 0 ? 'Tutti gli orari' : `+${x}`}
          </button>
        ))}
      </div>
      <div className="small muted">Il margine lascia qualche scelta in più alle famiglie. Gli slot non prenotati si eliminano quando vuoi.</div>
    </div>,
    <div key="r" className="stack" style={{ gap: 8 }}>
      {short > 0 && (
        <div className="xml-warn" role="alert">
          <b>Non bastano gli orari: si possono creare solo {fresh.length} slot su {missing}.</b> Ci sono {targetKids.length} bambini
          {already ? ` e ${teacherName} ha già ${already} slot` : ''}: ne mancherebbero {short}. Aggiungi altri giorni o allarga gli orari
          {mins > 10 ? ', oppure accorcia la durata' : ''} per avere uno slot per ogni bambino.
        </div>
      )}
      {already > 0 && <div className="small muted">{teacherName} ha già {already} slot futuri per {targetLabel}: si creano solo quelli che mancano.</div>}
      <div><b>{fresh.length} slot</b> da {mins} min per {targetLabel} ({targetKids.length} bambini){fresh.length > missing ? <>, di cui {fresh.length - missing} di margine</> : null}.</div>
      {unused > 0 && <div className="small muted">Bastano i primi orari: altri {unused} orari della tua disponibilità restano liberi e non vengono creati.</div>}
      {skipped > 0 && <div className="small muted">{skipped} orari saltati perché {teacherName} ha già uno slot in quel momento.</div>}
      <div className="stack" style={{ gap: 4 }}>
        {[...new Set(fresh.map((p) => p.date))].map((d) => (
          <div key={d} className="small"><b>{fmtDate(d)}</b>: {fresh.filter((p) => p.date === d).map((p) => p.time).join(' · ')}</div>
        ))}
      </div>
      {issues.map((i) => <div key={i} className="badge warn" style={{ alignSelf: 'flex-start', whiteSpace: 'normal' }}>{i}</div>)}
    </div>
  ];

  return (
    <div className="card">
      <div className="row between wrap">
        <h2>Crea gli slot in automatico · {teacherName}</h2>
        <div className="row" style={{ gap: 6 }}>
          <button type="button" className={`chip${guided ? ' on' : ''}`} onClick={() => setGuided(true)}>Guidata</button>
          <button type="button" className={`chip${!guided ? ' on' : ''}`} onClick={() => setGuided(false)}>Tutto insieme</button>
        </div>
      </div>
      {done && <div className={`badge ${done.tone}`} role={done.tone === 'ok' ? 'status' : 'alert'} style={{ whiteSpace: 'normal', alignSelf: 'flex-start' }}>{done.text}</div>}

      {guided ? (
        <>
          <ol className="steps" aria-label="Passi">
            {STEPS.map((s, i) => (
              <li key={s} className={i === step ? 'on' : i < step ? 'done' : ''}>
                <button type="button" onClick={() => setStep(i)} disabled={i > step && !stepOk.slice(0, i).every(Boolean)}>{i + 1}. {s}</button>
              </li>
            ))}
          </ol>
          <div className="label">{['Quali giorni sei disponibile?', 'In quali orari?', 'Quanto dura ogni colloquio?', 'Per chi sono gli slot?', 'Controlla e crea'][step]}</div>
          {parts[step]}
          <div className="row" style={{ gap: 8 }}>
            {step > 0 && <button type="button" className="btn outline" onClick={() => setStep(step - 1)}>Indietro</button>}
            {step < 4
              ? <button type="button" className="btn primary" disabled={!stepOk[step]} onClick={() => { setDone(null); setStep(step + 1); }}>Avanti</button>
              : <button type="button" className="btn primary" disabled={!stepOk[4] || busy} onClick={() => void create()}>{busy ? 'Creo gli slot…' : short > 0 ? `Crea solo ${fresh.length} slot su ${missing}` : `Crea ${fresh.length} slot`}</button>}
          </div>
        </>
      ) : (
        <>
          <div className="wizard-all">
            <div className="stack" style={{ gap: 6 }}><div className="label">1. Giorni</div>{parts[0]}</div>
            <div className="stack">
              <div className="stack" style={{ gap: 6 }}><div className="label">2. Orari</div>{parts[1]}</div>
              <div className="stack" style={{ gap: 6 }}>{parts[2]}</div>
              <div className="stack" style={{ gap: 6 }}><div className="label">3. Per chi</div>{parts[3]}</div>
            </div>
          </div>
          <div className="stack" style={{ gap: 6 }}><div className="label">Riepilogo</div>{parts[4]}</div>
          <div><button type="button" className="btn primary" disabled={!stepOk[4] || busy} onClick={() => void create()}>{busy ? 'Creo gli slot…' : short > 0 ? `Crea solo ${fresh.length} slot su ${missing}` : `Crea ${fresh.length} slot`}</button></div>
        </>
      )}
      <div className="small muted">Gli slot già prenotati non vengono mai toccati.</div>
    </div>
  );
}
