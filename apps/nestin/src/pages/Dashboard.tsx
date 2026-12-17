import { useNavigate } from 'react-router-dom';
import {
  BOOKING_META, MENU_WEEK, teacherColor, SCHEDULE, SCHOOL_MONTHS, SECTIONS, classSchedule, classShortName, eur, fmtDate, invoiceDeadline, itDate, groupName, loadMeTeacher,
  meetingsToday, monthOf, num, realToday, rettaOf, slotOfTeacher, useClasses, useCloud, useMeetings
} from '@nestin/shared';
import { useStore } from '../store';
import { retteMonth } from './Rette';
import { dueState, useTasks } from '../tasks';
import { dueLabel } from './Task';
import { coursesOn, courseFor, courseTime, todayWeekday, weekdayName } from '../courseSchedule';
import { teachersOfClass } from './AgendaSettimanale';

/** Ora attuale in Italia, "HH:MM". */
const nowRome = () => new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date());
const plusMins = (t: string, m: number) => {
  const [h, mm] = t.split(':').map(Number);
  const x = h * 60 + mm + m;
  return `${String(Math.floor(x / 60) % 24).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`;
};

/** Una voce dell'Agenda di oggi: classe, corso o colloquio. */
type AgendaItem = {
  key: string; start: string; end: string; kind: 'Classe' | 'Corso' | 'Colloquio';
  title: string; who?: string; meta: string; color?: string; to?: string; status?: { label: string; cls: string };
};

/**
 * Panoramica: ogni riquadro compare solo se il suo modulo è acceso e il ruolo lo può vedere
 * (can(key) = modulo acceso + sezione visibile + permesso del ruolo). I dati arrivano da Supabase
 * con le regole RLS, quindi un riquadro nascosto non avrebbe comunque dati da mostrare.
 */
export function Dashboard() {
  const { kids, absMon, can, role, courses, enrollments, invoices, payNotices, billState, costi } = useStore();
  const nav = useNavigate();
  const cloud = useCloud();
  const cls = useClasses();
  const { slots } = useMeetings();

  /** Oggi: data reale con l'accesso, data di esempio nella demo (la stessa dei colloqui). */
  const today = meetingsToday();
  const weekday = ((new Date(`${today}T12:00:00`).getDay() + 6) % 7) + 1 || todayWeekday();
  /** Il menù è dal lunedì al venerdì: nel fine settimana si mostra quello di lunedì. */
  const menuDay = weekday <= 5 ? MENU_WEEK[weekday - 1] : MENU_WEEK[0];
  const menuTitle = weekday <= 5 ? 'Menù di oggi' : 'Menù di lunedì';

  // L'Insegnante riceve i corsi senza prezzi (staff_courses): li vede anche lei.
  const showCorsi = can('corsi') || can('fatturazione') || courses.length > 0;
  const showColloqui = can('agenda') || can('colloqui');
  const showClassi = can('settimana');
  const showAgenda = showCorsi || showColloqui || showClassi;
  const showGiornata = can('diario');
  const showMenu = can('pasti');
  const showRette = can('rette');
  const showEconomico = can('economico');
  const showFatture = can('fatturazione');
  const showTask = can('task');
  const { tasks, myId } = useTasks();
  /** Da fare: i task aperti, prima quelli per me o per tutti, poi per scadenza (al massimo 6). */
  const openTasks = showTask ? tasks.filter((t) => !t.doneAt) : [];
  const dashTasks = [...openTasks].sort((a, b) => Number(!!a.assignedTo && a.assignedTo !== myId) - Number(!!b.assignedTo && b.assignedTo !== myId)).slice(0, 6);

  // Corsi di oggi
  const todayCourses = showCorsi ? coursesOn(courses, weekday) : [];
  const enrolledIn = (cid: number) => kids.filter((k) => (enrollments[k.id] ?? []).includes(cid)).length;

  // Colloqui di oggi (l'Insegnante vede solo i suoi, come nella pagina Colloqui)
  const teacherId = role === 'maestra' ? (cloud.role === 'staff' ? cloud.userId : loadMeTeacher()) : undefined;
  const todayMeetings = showColloqui
    ? slots.filter((s) => s.date === today && s.booking && s.booking.status !== 'rifiutato' && (!teacherId || slotOfTeacher(s, teacherId, cls)))
      .sort((a, b) => a.time.localeCompare(b.time))
    : [];
  const kidName = (id: number) => kids.find((k) => k.id === id)?.name ?? 'Bambino';

  // Classi di oggi (Agenda settimanale): l'Insegnante vede le sue, se ne ha; altrimenti tutte.
  const classesToday = showClassi
    ? cls.classes.flatMap((c) => { const sc = classSchedule(c); return sc && sc.day === weekday ? [{ c, ...sc, tIds: teachersOfClass(cls, c) }] : []; })
    : [];
  const myClasses = teacherId ? classesToday.filter((i) => i.tIds.includes(teacherId)) : [];
  const shownClasses = teacherId && myClasses.length ? myClasses : classesToday;
  const tName = (id: string) => cls.teachers.find((t) => t.id === id)?.name ?? '';

  /** Agenda di oggi: classi, corsi e colloqui insieme, in ordine di orario. */
  const agenda: AgendaItem[] = [
    ...shownClasses.map((i): AgendaItem => {
      const secName = i.c.sec ? SECTIONS[i.c.sec]?.name : undefined;
      return {
        key: `c${i.c.id}`, start: i.start, end: i.end, kind: 'Classe', to: '/settimana',
        title: classShortName(i.c, secName), who: i.tIds.map(tName).filter(Boolean).join(', ') || undefined,
        color: i.c.sec ? SECTIONS[i.c.sec]?.color : undefined,
        meta: [secName, `${i.c.kidIds.length} ${i.c.kidIds.length === 1 ? 'bambino' : 'bambini'}`].filter(Boolean).join(' · ')
      };
    }),
    ...todayCourses.map((c): AgendaItem => {
      const n = enrolledIn(c.id);
      return {
        key: `k${c.id}`, start: c.start ?? '', end: c.end ?? '', kind: 'Corso', to: can('corsi') ? '/corsi' : undefined,
        title: c.name, color: c.sec ? SECTIONS[c.sec]?.color : undefined,
        meta: [courseFor(c, cls), c.teacher, n ? `${n} ${n === 1 ? 'iscritto' : 'iscritti'}` : 'nessun iscritto'].filter(Boolean).join(' · ')
      };
    }),
    ...todayMeetings.map((s): AgendaItem => ({
      key: `m${s.id}`, start: s.time, end: plusMins(s.time, s.mins || 15), kind: 'Colloquio', to: '/agenda',
      title: `Colloquio · ${kidName(s.booking!.kidId)}`, color: teacherColor(s.teacherId, cls),
      meta: [groupName(cls, s.sec, s.classId, s.booking!.kidId), s.teacherName].filter(Boolean).join(' · '),
      status: BOOKING_META[s.booking!.status]
    }))
  ].sort((a, b) => (a.start || '99').localeCompare(b.start || '99') || a.end.localeCompare(b.end) || a.title.localeCompare(b.title));
  const now = nowRome();
  /** Passato / adesso solo sulla data vera di oggi (nella demo la data è di esempio). */
  const live = today === realToday();
  const nextIdx = live ? agenda.findIndex((a) => !a.start || (a.end || a.start) > now) : 0;
  const emptyWhat = [showClassi && 'classi', showCorsi && 'corsi', showColloqui && 'colloqui'].filter(Boolean) as string[];
  const emptyText = emptyWhat.length > 1 ? emptyWhat.slice(0, -1).join(', ') + ' e ' + emptyWhat[emptyWhat.length - 1] : emptyWhat[0];

  // Rette del mese: dagli avvisi di pagamento (inviato → pagato → fattura emessa)
  const dayNow = realToday();
  const payMonth = retteMonth(Object.keys(payNotices));
  const monthNotices = Object.values(payNotices).filter((n) => n.monthKey === payMonth);
  const payMonthLabel = monthOf(payMonth).label.split(' ')[0];
  const dovuto = monthNotices.length ? monthNotices.reduce((a, n) => a + n.total, 0) : kids.reduce((a, k) => a + rettaOf(k), 0);
  const incassato = monthNotices.filter((n) => n.status === 'paid').reduce((a, n) => a + n.total, 0);
  const unpaid = monthNotices.filter((n) => n.status === 'sent');
  const late = unpaid.filter((n) => n.due < dayNow);

  // Economico
  const costTot = num(costi.personale) + num(costi.cucina) + num(costi.altri);
  const margin = dovuto - costTot;

  // Fatture: si creano solo per chi ha pagato l'avviso (entro il venerdì della settimana del pagamento);
  // "da incassare" = avvisi inviati e non ancora pagati; "da avvisare" = famiglie del mese in corso senza avviso.
  const nowKey = dayNow.slice(0, 7);
  const toInvoice = Object.values(payNotices).filter((n) => billState(n.monthKey, n.kidId) === 'paid');
  const invoiceBy = toInvoice.map((n) => invoiceDeadline(n.paidOn ?? dayNow)).sort()[0];
  const toCollect = Object.values(payNotices).filter((n) => n.status === 'sent');
  const curMonth = SCHOOL_MONTHS.filter((m) => m.key <= nowKey).pop();
  const toNotify = curMonth ? kids.filter((k) => billState(curMonth.key, k.id) === 'todo').length : 0;

  const meals = kids.length - kids.filter((k) => absMon[k.id]).length;
  const hasTodo = showTask || showMenu || showRette;
  const hasMoney = showRette || showEconomico || showFatture;

  return (
    <section className="stack" style={{ gap: 24 }}>
      {hasMoney && (
        <div className="grid4">
          {showRette && (
            <button className="card" style={{ padding: 22, gap: 4, textAlign: 'left' }} onClick={() => nav('/rette')}>
              <div className="label">Rette incassate</div>
              <div className="big" style={{ fontSize: 32, color: 'var(--ok-fg)' }}>{eur(incassato)}</div>
              <div className="muted small">su {eur(dovuto)} di {payMonthLabel}</div>
            </button>
          )}
          {showRette && (
            <button className="card" style={{ padding: 22, gap: 4, textAlign: 'left' }} onClick={() => nav('/rette')}>
              <div className="label">Da incassare</div>
              <div className="big" style={{ fontSize: 32 }}>{eur(dovuto - incassato)}</div>
              <div className="muted small">
                {unpaid.length} famiglie{late.length > 0 && <> · <span style={{ color: 'var(--bad-fg)', fontWeight: 700 }}>{late.length} in ritardo</span></>}
              </div>
            </button>
          )}
          {showEconomico && (
            <button className="card" style={{ padding: 22, gap: 4, textAlign: 'left' }} onClick={() => nav('/economico')}>
              <div className="label">Margine del mese</div>
              <div className="big" style={{ fontSize: 32, color: margin >= 0 ? 'var(--ok-fg)' : 'var(--bad-fg)' }}>{eur(margin)}</div>
              <div className="muted small">ricavi {eur(dovuto)} · costi {eur(costTot)}</div>
            </button>
          )}
          {showFatture && (
            <button className="card sun" style={{ padding: 22, gap: 4, textAlign: 'left' }} onClick={() => nav('/fatturazione')}>
              <div className="label" style={{ color: 'var(--warn-fg)' }}>Fatture</div>
              {toInvoice.length ? (
                <>
                  <div className="big" style={{ fontSize: 32 }}>{toInvoice.length} da creare</div>
                  <div className="small" style={{ color: invoiceBy && invoiceBy < dayNow ? 'var(--bad-fg)' : 'var(--warn-fg)' }}>
                    Pagate: {eur(toInvoice.reduce((a, n) => a + n.total, 0))}{invoiceBy ? ` · entro ven ${itDate(invoiceBy).slice(0, 5)}` : ''}
                  </div>
                </>
              ) : (
                <>
                  <div className="big" style={{ fontSize: 32 }}>In pari</div>
                  <div className="small" style={{ color: 'var(--warn-fg)' }}>Nessun pagamento in attesa di fattura</div>
                </>
              )}
              <div className="small" style={{ color: 'var(--warn-fg)', fontWeight: 700 }}>
                {toCollect.length ? `${toCollect.length} avvisi da incassare · ${eur(toCollect.reduce((a, n) => a + n.total, 0))}` : 'Nessun avviso da incassare'}
                {toNotify > 0 && curMonth ? ` · ${toNotify} da avvisare per ${curMonth.label.split(' ')[0]}` : ''}
              </div>
            </button>
          )}
        </div>
      )}

      {(showAgenda || showGiornata || hasTodo || showMenu) && (
      <div className="stack dash-tiles">
      {showAgenda && (
        <div className="card dash-agenda" style={{ gap: 10 }}>
          <div className="row between wrap">
            <h2>Agenda di oggi</h2>
            <span className="muted small">{fmtDate(today)}</span>
          </div>
          {agenda.length === 0 && (
            <div className="muted">
              Niente in agenda {weekday <= 5 ? 'oggi' : 'nel fine settimana'} ({emptyText}).
              {showCorsi && can('corsi') && courses.length > 0 && !courses.some((c) => c.days?.length) && <> Scegli i giorni dei corsi nella pagina <button className="btn ghost" style={{ padding: 0, fontSize: 'inherit', minHeight: 0 }} onClick={() => nav('/corsi')}>Corsi</button>.</>}
            </div>
          )}
          {agenda.length > 0 && (
          <div className="dash-ag-list" style={{ ['--ag-rows' as string]: Math.ceil(agenda.length / 2) }}>
          {agenda.map((a, i) => {
            const past = live && (nextIdx === -1 || i < nextIdx);
            const running = live && !past && !!a.start && a.start <= now;
            const body = (
              <>
                <span className="dash-ag-time">{a.start ? (a.end ? `${a.start}–${a.end}` : a.start) : 'Orario da definire'}</span>
                <span className="dash-ag-main" style={a.color ? { borderLeftColor: a.color } : undefined}>
                  <span><b>{a.title}</b>{a.who && <span className="dash-ag-who"> · {a.who}</span>}</span>
                  {a.meta && <span className="muted small">{a.meta}</span>}
                </span>
                <span className="dash-ag-tags">
                  {running && <span className="badge ok">Adesso</span>}
                  {a.status ? <span className={`badge ${a.status.cls}`}>{a.status.label}</span> : <span className="badge navy-soft">{a.kind}</span>}
                </span>
              </>
            );
            const colTop = i === Math.ceil(agenda.length / 2) ? ' col2' : '';
            const cn = `dash-ag-row${past ? ' past' : ''}${live && i === nextIdx ? ' next' : ''}${colTop}`;
            return a.to
              ? <button key={a.key} className={cn} onClick={() => nav(a.to!)}>{body}</button>
              : <div key={a.key} className={cn}>{body}</div>;
          })}
          </div>
          )}
        </div>
      )}

      {(showGiornata || hasTodo || showMenu) && (
        <div className={`dash-group ${showGiornata && (hasTodo || showMenu) ? 'split' : 'stack'}`}>
          {showGiornata && (
            <div className="card" style={{ gap: 16 }}>
              <h2>La giornata</h2>
              {SCHEDULE.map((r) => (
                <div key={r.when} style={{ display: 'grid', gridTemplateColumns: '120px minmax(0,1fr)', gap: 12 }}>
                  <span className="muted" style={{ fontWeight: 700 }}>{r.when}</span><span>{r.what}</span>
                </div>
              ))}
            </div>
          )}
          {(hasTodo || showMenu) && (
            <div className="dash-group stack">
              {hasTodo && (
                <div className="card" style={{ gap: 10 }}>
                  <h2>Da fare</h2>
                  {showTask && dashTasks.map((t) => (
                    <button key={t.id} className="todo" onClick={() => nav('/task')}>
                      <span>{t.title}</span>
                      {t.due && <span className={`badge ${{ late: 'bad', today: 'warn', later: 'info' }[dueState(t.due)!]}`}>{dueLabel(t.due).replace('Entro il ', '')}</span>}
                    </button>
                  ))}
                  {showTask && openTasks.length > dashTasks.length && (
                    <button className="todo" onClick={() => nav('/task')}><span className="muted">Altri task aperti</span><span className="badge navy-soft">{openTasks.length - dashTasks.length}</span></button>
                  )}
                  {showTask && openTasks.length === 0 && (
                    <button className="todo" onClick={() => nav('/task')}><span className="muted">Nessun task aperto</span><span className="badge sun">Aggiungi</span></button>
                  )}
                  {showMenu && <button className="todo" onClick={() => nav('/pasti')}><span>Pasti di lunedì da confermare</span><span className="badge info">{meals}</span></button>}
                  {showRette && <button className="todo" onClick={() => nav('/rette')}><span>Rette da incassare</span><span className="badge bad">{unpaid.length}</span></button>}
                </div>
              )}
              {showMenu && (
                <div className="card" style={{ gap: 6 }}>
                  <h2 style={{ marginBottom: 4 }}>{menuTitle}</h2>
                  <div><span className="muted">Primo</span> · {menuDay.primo}</div>
                  <div><span className="muted">Secondo</span> · {menuDay.secondo}</div>
                  <div><span className="muted">Contorno</span> · {menuDay.contorno}</div>
                  <div><span className="muted">Frutta</span> · Di stagione</div>
                  <div className="muted small" style={{ marginTop: 4 }}>3 menù alternativi attivi per allergie e intolleranze</div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      </div>
      )}

      {!hasMoney && !showAgenda && !showGiornata && !hasTodo && !showMenu && (
        <div className="card muted">Per il tuo ruolo non ci sono ancora riquadri da mostrare: i moduli accesi e i permessi li decide l’Amministratore.</div>
      )}
    </section>
  );
}
