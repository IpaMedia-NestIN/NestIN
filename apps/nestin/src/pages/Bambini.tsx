import { useEffect, useRef, useState } from 'react';
import type { Payer } from '@nestin/shared';
import { SECTIONS, classOfKid, eur2, initials, isAdmin, useClasses, useCloud } from '@nestin/shared';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useStore } from '../store';
import { FamilyCode, kidEmails } from '../FamilyCode';
import { FamilyCodeEmailBulk } from '../FamilyCodeEmailBulk';
import { KidPrivacy } from '../KidPrivacy';
import { retteMonth } from './Rette';
import { Modal } from '../Modal';
import { VociManuali } from './PrestazioniUnaTantum';
import { KidForm } from './KidForm';
import { RettaScheda } from './RettaScheda';
import { DEFAULT_MONTH, buildLines, monthOf } from '@nestin/shared';
import { payerIssues } from '../fatturaPaCheck';

export function Bambini() {
  const cls = useClasses();
  const { kids, reloadAll, payNotices, can, courses, enrollments, kidEnrollments, courseLink, toggleEnroll, replaceEnroll, school, payers } = useStore();
  const admin = isAdmin(useCloud());
  /** Finestra "Codici via email" (invio massivo del codice NestApp) */
  const [bulkMail, setBulkMail] = useState(false);
  const payMonth = retteMonth(Object.keys(payNotices));
  const [q, setQ] = useState('');
  // La scheda aperta sta nella cronologia: il tasto indietro del telefono la chiude
  const location = useLocation();
  const navigate = useNavigate();
  const nav = (location.state as { kid?: number; edit?: boolean } | null) ?? {};
  const selId = nav.kid ?? null;
  /** Modulo aperto: nuovo bambino (senza kid) o modifica della scheda aperta */
  const editing = nav.edit === true;
  const canEdit = can('bambini_modifica');
  const pushed = useRef(false);
  const editPushed = useRef(false);
  const openKid = (id: number) => {
    if (selId === id && !editing) return;
    navigate(location.pathname, { state: { kid: id }, replace: selId !== null });
    if (selId === null) pushed.current = true;
  };
  const closeKid = () => {
    if (pushed.current) { pushed.current = false; navigate(-1); }
    else navigate(location.pathname, { replace: true, state: null });
  };
  /** Apre il modulo (nuovo bambino o modifica): il tasto indietro torna dove si era. */
  const openEdit = (id?: number) => {
    navigate(location.pathname, { state: { kid: id, edit: true } });
    editPushed.current = true;
  };
  const closeEdit = () => {
    if (editPushed.current) { editPushed.current = false; navigate(-1); }
    else navigate(location.pathname, { replace: true, state: selId != null ? { kid: selId } : null });
  };
  const savedEdit = (id: number) => {
    // Modifica: si torna alla scheda. Nuovo bambino: al posto del modulo si apre la sua scheda.
    if (selId != null) { closeEdit(); return; }
    editPushed.current = false;
    pushed.current = true;
    navigate(location.pathname, { replace: true, state: { kid: id } });
  };
  useEffect(() => { if (selId === null && !editing) pushed.current = false; }, [selId, editing]);
  useEffect(() => { if (!editing) editPushed.current = false; }, [editing]);
  /**
   * Dove sta il bambino, senza ripetizioni: la classe (che di solito contiene già il nome della sezione,
   * es. "Cambridge · Kid's Box 2 · Lun 15:00-16:20"), la sezione solo se il nome della classe non la dice.
   * Con "sezioni e classi" la sezione segue la classe: si cambia da Classi e Maestre, non dalla scheda.
   */
  const place = (kidId: number, sec: string) => {
    const secName = SECTIONS[sec]?.name ?? sec;
    if (cls.structure === 'solo_sezioni') return secName;
    const c = classOfKid(cls, kidId);
    if (cls.structure === 'solo_classi') return c?.name ?? 'Senza classe';
    if (!c) return `${secName} · senza classe`;
    return c.name.toLowerCase().startsWith(secName.toLowerCase()) ? c.name : `${secName} · ${c.name}`;
  };
  /** Chi ha Fatturazione vede se l'intestatario fattura ha tutti i dati che lo SdI richiede. */
  const billing = can('fatturazione');
  const payerOk = (kidId: number) => !!payers[kidId] && payerIssues(payers[kidId]).length === 0;
  const etaTxt = (eta: string) => (eta && eta !== '—' ? ` · ${eta}` : '');
  const list = kids.filter((k) => k.name.toLowerCase().includes(q.trim().toLowerCase()));
  const found = kids.find((k) => k.id === selId);
  const sel = editing ? undefined : found;
  const editKid = editing ? found : undefined;
  const mine = sel ? enrollments[sel.id] ?? [] : [];
  const preview = sel ? buildLines(sel, mine, courses, school, monthOf(DEFAULT_MONTH).label) : null;
  /** Altri bambini con almeno un corso, da cui copiare l'iscrizione (es. fratelli) */
  const donors = sel ? kids.filter((k) => k.id !== sel.id && (kidEnrollments[k.id] ?? []).length > 0) : [];
  /** Corsi per classe (Impostazioni): il bambino in una classe ha i corsi della classe, non si spuntano qui. */
  const selClass = sel && courseLink === 'class' ? classOfKid(cls, sel.id) : undefined;

  return (
    <section className="kids-page">
      <div className="card" style={{ padding: 20, gap: 10 }}>
        <div className="row between wrap" style={{ gap: 10 }}>
          <label className="label" htmlFor="cerca">Cerca un bambino</label>
          <div className="row wrap" style={{ gap: 8 }}>
            {admin && <button className="btn outline sm" onClick={() => setBulkMail(true)}>✉️ Codici NestApp via email</button>}
            {canEdit && <button className="btn primary sm" onClick={() => openEdit()}>+ Nuovo bambino</button>}
          </div>
        </div>
        <input id="cerca" className="input" placeholder="Nome o cognome" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="kid-grid">
        {list.map((k) => (
          <button key={k.id} className={`list-btn${selId === k.id ? ' sel' : ''}`} onClick={() => openKid(k.id)} aria-haspopup="dialog">
            <span className={`avatar ${k.sec}`} style={{ width: 48, height: 48, fontSize: 17 }}>{initials(k.name)}</span>
            <span style={{ display: 'flex', flexDirection: 'column' }}>
              <span className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                <b>{k.name}</b>
                {billing && payerOk(k.id) && <span className="badge ok" style={{ fontSize: 11, padding: '1px 8px' }} title="Intestatario fattura completo">✓ Dati fattura</span>}
              </span>
              <span className="muted small">
                {place(k.id, k.sec)}{etaTxt(k.eta)}
                {can('corsi') && (enrollments[k.id] ?? []).length > 0 && ` · ${(enrollments[k.id] ?? []).length} ${(enrollments[k.id] ?? []).length === 1 ? 'corso' : 'corsi'}`}
              </span>
            </span>
          </button>
        ))}
        </div>
        {list.length === 0 && <div className="muted">Nessun bambino trovato.</div>}
      </div>

      {admin && (
        <Modal
          open={bulkMail && !sel && !editing}
          onClose={() => setBulkMail(false)}
          labelledBy="codici-email"
          title={<span className="big" style={{ fontSize: 22 }}>Codici NestApp via email</span>}
        >
          {bulkMail && <FamilyCodeEmailBulk kids={kids} payers={payers} onOpenKid={openKid} />}
        </Modal>
      )}

      <Modal
        open={editing && (selId == null || !!editKid)}
        onClose={closeEdit}
        labelledBy="modulo-bambino"
        title={<span className="big" style={{ fontSize: 22 }}>{editKid ? `Modifica ${editKid.name}` : 'Nuovo bambino'}</span>}
      >
        {editing && canEdit && (selId == null || editKid) && (
          <KidForm key={editKid?.id ?? 'nuovo'} kid={editKid} onSaved={savedEdit} onCancel={closeEdit} />
        )}
        {editing && !canEdit && <div className="muted">Il vostro ruolo non ha il permesso di inserire o modificare i bambini.</div>}
      </Modal>

      <Modal
        open={!!sel}
        onClose={closeKid}
        labelledBy="scheda-bambino"
        title={sel && (
          <span className="row" style={{ gap: 12, flexWrap: 'nowrap' }}>
            <span className={`avatar ${sel.sec}`} style={{ width: 48, height: 48, fontSize: 17, flex: 'none' }}>{initials(sel.name)}</span>
            <span className="big" style={{ fontSize: 22, lineHeight: 1.15 }}>{sel.name}</span>
          </span>
        )}
      >
        {sel && (
          <>
            <div>
              <div>
                <div className="muted">{place(sel.id, sel.sec)}{etaTxt(sel.eta)}</div>
                {canEdit && (cls.structure === 'solo_sezioni'
                  ? <div className="muted small">La sezione si cambia da “Modifica dati”.</div>
                  : can('classi') && <div className="muted small">{cls.structure === 'sezioni_classi' ? 'Classe e sezione si cambiano' : 'La classe si cambia'} da <Link to="/classi">Classi e Maestre</Link>.</div>)}
              </div>
            </div>
            {canEdit && (
              <div><button className="btn outline sm" onClick={() => openEdit(sel.id)}>Modifica dati</button></div>
            )}
            <div style={{ borderTop: '1px solid var(--line-soft)', paddingTop: 12 }}><div className="label">Allergie e note</div>{sel.nota || '—'}</div>
            {sel.nascita && <div><div className="label">Data di nascita</div>{new Date(sel.nascita + 'T12:00:00').toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric' })}</div>}
            <div><div className="label">Contatto principale</div>{sel.contatto || '—'}{sel.email && <div className="small">{sel.email}</div>}</div>
            {(sel.contatto2 || sel.email2) && <div><div className="label">Secondo contatto</div>{sel.contatto2 || '—'}{sel.email2 && <div className="small">{sel.email2}</div>}</div>}
            <div><div className="label">Deleghe al ritiro</div>{sel.delega}</div>
            {billing && <PayerBox payer={payers[sel.id]} />}
            <div><div className="label">Presenza oggi</div>{sel.present ? 'Presente dalle ' + sel.ingresso : 'Assente'}</div>
            <div>
              <div className="label">Corsi</div>
              {selClass ? (
                <div style={{ marginTop: 4 }}>
                  <div>{courses.filter((c) => mine.includes(c.id)).map((c) => `${c.name} (${String(c.hours).replace('.', ',')} h/sett.)`).join(', ') || 'Nessun corso'}</div>
                  <div className="small muted">
                    Corsi della classe {selClass.name}: valgono per tutti i suoi bambini.
                    {can('corsi') && <> Si cambiano nella pagina <Link to="/corsi" state={{ classes: true }}>Corsi</Link>.</>}
                  </div>
                </div>
              ) : can('corsi') ? (
                <>
                  {courseLink === 'class' && <div className="small muted">Non è in nessuna classe: tiene i corsi scelti qui.</div>}
                  <div className="row wrap" style={{ gap: 8, marginTop: 6 }}>
                    {courses.map((c) => {
                      const on = mine.includes(c.id);
                      return (
                        <button key={c.id} className={`chip${on ? ' on' : ''}`} aria-pressed={on} onClick={() => toggleEnroll(sel.id, c.id)}>
                          {on ? '✓ ' : '+ '}{c.name} · {eur2(c.price)}
                        </button>
                      );
                    })}
                    {courses.length === 0 && <span className="muted">Nessun corso a listino.</span>}
                  </div>
                  <div className="row wrap small" style={{ gap: 8, marginTop: 10 }}>
                    {courses.length > 0 && (
                      <button className="btn ghost small" onClick={() => replaceEnroll(sel.id, mine.length === courses.length ? [] : courses.map((c) => c.id))}>
                        {mine.length === courses.length ? 'Togli tutti' : 'Tutti i corsi'}
                      </button>
                    )}
                    {donors.length > 0 && (
                      <select
                        className="input" style={{ width: 'auto' }} value=""
                        onChange={(e) => { if (e.target.value) replaceEnroll(sel.id, kidEnrollments[Number(e.target.value)] ?? []); }}
                        aria-label="Copia i corsi da un altro bambino"
                      >
                        <option value="">Copia i corsi da…</option>
                        {donors.map((k) => <option key={k.id} value={k.id}>{k.name} ({(kidEnrollments[k.id] ?? []).length})</option>)}
                      </select>
                    )}
                    <Link to="/corsi" state={{ assign: mine }} className="muted">Assegna a più bambini</Link>
                  </div>
                </>
              ) : (
                <div>{courses.filter((c) => (enrollments[sel.id] ?? []).includes(c.id)).map((c) => `${c.name} (${String(c.hours).replace('.', ',')} h/sett.)`).join(', ') || 'Nessun corso'}</div>
              )}
            </div>
            {can('fatturazione') && preview && (
              <div>
                <div className="label">Anteprima fattura di {monthOf(DEFAULT_MONTH).label}</div>
                <div className="invoice-preview small" style={{ marginTop: 6 }}>
                  {preview.lines.map((l, i) => (
                    <div key={i} className="row"><span>{l.desc}</span><b>{eur2(l.amount)}</b></div>
                  ))}
                  <div className="row" style={{ borderTop: '1px solid var(--line)', paddingTop: 6, marginTop: 2 }}><b>Totale</b><b>{eur2(preview.total)}</b></div>
                </div>
              </div>
            )}
            {can('fatturazione') && <VociManuali kidId={sel.id} />}
            <FamilyCode kidId={sel.id} kidName={sel.name} contatto={sel.contatto}
              emails={kidEmails(sel).length ? kidEmails(sel) : kidEmails({ email: payers[sel.id]?.email })} />
            {(can('rette') || can('fatturazione')) && <RettaScheda key={sel.id} kidId={sel.id} initialMonth={payMonth} />}
            <KidPrivacy key={`privacy-${sel.id}`} kidId={sel.id} kidName={sel.name} onErased={() => { closeKid(); void reloadAll(); }} />
          </>
        )}
      </Modal>
    </section>
  );
}

/** Intestatario fattura nella scheda: i campi usati in fattura e cosa manca per lo SdI. */
function PayerBox({ payer }: { payer?: Payer }) {
  const issues = payerIssues(payer);
  const row = (label: string, value?: string) => (
    <div className="row" style={{ gap: 8, flexWrap: 'nowrap' }}><span className="muted small" style={{ minWidth: 92 }}>{label}</span><span style={{ wordBreak: 'break-word' }}>{value?.trim() || '—'}</span></div>
  );
  return (
    <div>
      <div className="row" style={{ gap: 8 }}>
        <span className="label">Intestatario fattura</span>
        {issues.length === 0
          ? <span className="badge ok">✓ Dati completi</span>
          : <span className="badge warn">{payer ? 'Dati incompleti' : 'Mancante'}</span>}
      </div>
      {payer && (
        <div className="small" style={{ display: 'grid', gap: 2, marginTop: 4 }}>
          {row('Nome', payer.name)}
          {row('Codice fiscale', payer.cf)}
          {row('Indirizzo', payer.address)}
          {row('CAP e comune', [payer.cap, payer.city].filter(Boolean).join(' ') + (payer.prov ? ` (${payer.prov})` : ''))}
          {row('Email', payer.email)}
        </div>
      )}
      {issues.length > 0 && <div className="small" style={{ color: 'var(--warn-fg)', marginTop: 4 }}>Da sistemare: {issues.join(', ')}. Si corregge da “Modifica dati”.</div>}
    </div>
  );
}
