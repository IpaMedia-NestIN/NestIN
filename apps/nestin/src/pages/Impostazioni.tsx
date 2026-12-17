import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ASSIGN_MODE_LABEL, COURSE_LINKS, SCHOOL, STRUCTURES, showSections, useAutoConfirm, useChangeDays, useClasses, useTeacherOwnKids, type AssignMode } from '@nestin/shared';
import { SezioniScuola } from './SezioniScuola';
import { PrivacyAdmin } from './PrivacyAdmin';
import { DataRetention } from './DataRetention';

const MODES: { id: AssignMode; desc: string }[] = [
  { id: 'class', desc: 'Ogni maestra segue una o più classi intere. I bambini nuovi di una classe passano subito alle sue maestre.' },
  { id: 'kid', desc: 'Ogni maestra segue dei bambini scelti uno per uno, anche di classi diverse (es. sostegno, corsi, gruppi misti).' }
];

/** Impostazioni generali della scuola: scheda della scuola, sezioni (nome, posti, retta…) e come si associano le maestre. */
export function Impostazioni() {
  const c = useClasses();
  return (
    <div className="stack">
      <div className="card" style={{ gap: 12 }}>
        <h2>{SCHOOL.name}</h2>
        <div className="muted">
          Tel. <a href={`tel:+39${SCHOOL.phone.replace(/\s/g, '')}`}>{SCHOOL.phone}</a> · <a href={SCHOOL.web} target="_blank" rel="noreferrer">sito</a> · <a href={SCHOOL.social.facebook} target="_blank" rel="noreferrer">Facebook</a> · <a href={SCHOOL.social.instagram} target="_blank" rel="noreferrer">Instagram</a>
        </div>
        {SCHOOL.sedi.map((s) => (
          <div key={s.name} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <b>{s.name}</b>
            <span>{s.address}</span>
            <span className="small">{s.what}</span>
            <span className="small muted">{s.note}</span>
          </div>
        ))}
        <div className="small"><b>Servizi:</b> {SCHOOL.servizi.join(' · ')}</div>
        <div className="small"><b>Progetti:</b> {SCHOOL.progetti.join(' · ')}</div>
        <div className="small"><b>Calendario:</b> {SCHOOL.calendario.join(' · ')}</div>
      </div>
      <div className="card">
        <h2>Organizzazione della scuola</h2>
        <div className="muted">Scegli se la scuola lavora con sezioni che contengono classi, solo con le classi o solo con le sezioni.</div>
        <div className="stack" style={{ gap: 10 }}>
          {STRUCTURES.map((m) => (
            <label key={m.id} className={`flagchk${c.structure === m.id ? ' on' : ''}`} style={{ alignItems: 'flex-start', padding: '12px 18px', borderRadius: 16 }}>
              <input type="radio" name="structure" checked={c.structure === m.id} onChange={() => c.setStructure(m.id)} style={{ marginTop: 3 }} />
              <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                <b>{m.label}</b>
                <span className="small" style={{ fontWeight: 400 }}>{m.desc}</span>
              </span>
            </label>
          ))}
        </div>
        <div className="small muted">
          {c.structure === 'solo_sezioni'
            ? 'Ogni sezione ha già la sua classe: i bambini vengono messi in automatico nella classe della propria sezione. Le maestre si associano in Sezioni e maestre.'
            : c.structure === 'solo_classi'
              ? 'Le sezioni restano salvate (servono per la retta) ma non si vedono più: se torni indietro le ritrovi.'
              : 'Ogni classe va collegata a una sezione: lo scegli in Classi.'}
          {c.source === 'admin' ? ' Salvato su Supabase.' : c.source === 'local' ? ' Demo senza server: non viene salvato.' : ''}
        </div>
      </div>
      {showSections(c.structure) && <SezioniScuola />}
      <div className="card">
        <h2>Come si associano le maestre</h2>
        <div className="muted">Decide cosa vede ogni Insegnante e per chi può creare gli slot dei colloqui.</div>
        <div className="stack" style={{ gap: 10 }}>
          {MODES.map((m) => (
            <label key={m.id} className={`flagchk${c.mode === m.id ? ' on' : ''}`} style={{ alignItems: 'flex-start', padding: '12px 18px', borderRadius: 16 }}>
              <input type="radio" name="mode" checked={c.mode === m.id} onChange={() => c.setMode(m.id)} style={{ marginTop: 3 }} />
              <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                <b>{ASSIGN_MODE_LABEL[m.id]}</b>
                <span className="small" style={{ fontWeight: 400 }}>{m.desc}</span>
              </span>
            </label>
          ))}
        </div>
        <div className="small muted">
          Le associazioni fatte nell’altro modo restano salvate: se torni indietro le ritrovi. Si assegnano in <Link to="/classi">{c.structure === 'solo_sezioni' ? 'Sezioni e maestre' : 'Classi'}</Link>.
          {c.source === 'admin' ? ' Salvato su Supabase.' : c.source === 'local' ? ' Demo senza server: non viene salvato.' : ''}
        </div>
      </div>
      <MaestreSoloPropri local={c.source === 'local'} mode={c.mode} />
      <div className="card">
        <h2>Come si collegano i corsi</h2>
        <div className="muted">Decide come si assegnano i corsi del listino e quindi cosa entra nella scheda del bambino, nella Panoramica e nelle fatture.</div>
        <div className="stack" style={{ gap: 10 }}>
          {COURSE_LINKS.map((m) => (
            <label key={m.id} className={`flagchk${c.courseLink === m.id ? ' on' : ''}`} style={{ alignItems: 'flex-start', padding: '12px 18px', borderRadius: 16 }}>
              <input type="radio" name="courseLink" checked={c.courseLink === m.id} onChange={() => c.setCourseLink(m.id)} style={{ marginTop: 3 }} />
              <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                <b>{m.label}</b>
                <span className="small" style={{ fontWeight: 400 }}>{m.desc}</span>
              </span>
            </label>
          ))}
        </div>
        <div className="small muted">
          I corsi scelti nell’altro modo restano salvati: se torni indietro li ritrovi. Si assegnano nella pagina <Link to="/corsi">Corsi</Link>.
          {c.courseLink === 'class' ? ' I bambini che non sono in nessuna classe tengono i propri corsi.' : ''}
          {c.source === 'admin' ? ' Salvato su Supabase.' : c.source === 'local' ? ' Demo senza server: non viene salvato.' : ''}
        </div>
      </div>
      <ColloquiGenitori local={c.source === 'local'} />
      <PrivacyAdmin local={c.source === 'local'} />
      <DataRetention local={c.source === 'local'} />
    </div>
  );
}

/** Fino a quanti giorni prima i genitori possono modificare o annullare il colloquio in NestApp. */
function ColloquiGenitori({ local }: { local: boolean }) {
  const [days, setDays] = useChangeDays();
  const [autoConfirm, setAutoConfirm] = useAutoConfirm();
  const [text, setText] = useState(String(days));
  useEffect(() => setText(String(days)), [days]);
  const commit = () => {
    const n = Number(text);
    if (text.trim() === '' || !Number.isFinite(n)) { setText(String(days)); return; }
    if (Math.round(n) !== days) setDays(n); else setText(String(days));
  };
  return (
    <div className="card">
      <h2>Colloqui: prenotazioni dei genitori</h2>
      <label className="row" style={{ gap: 10, alignItems: 'flex-start', cursor: 'pointer' }}>
        <input type="checkbox" checked={!autoConfirm} onChange={(e) => setAutoConfirm(!e.target.checked)} style={{ marginTop: 3 }} />
        <span>
          <b>La maestra deve confermare le prenotazioni</b>
          <div className="small muted">
            {autoConfirm
              ? 'Ora no: la prenotazione fatta dai genitori in NestApp è confermata subito e la famiglia riceve l’avviso di conferma. La maestra la vede già confermata in Agenda e può comunque spostarla o liberarla.'
              : 'Ora sì: la prenotazione resta «In attesa di conferma» finché la maestra non la conferma (o rifiuta) in Agenda; poi la famiglia riceve l’avviso.'}
          </div>
        </span>
      </label>
      <div className="muted">
        In NestApp i genitori possono spostare o annullare la propria prenotazione fino a questo numero di giorni prima del colloquio.
        Dopo devono contattare la scuola, che può spostarla o liberarla dalla pagina Colloqui.
      </div>
      <label className="row" style={{ gap: 10, alignItems: 'center' }}>
        <span className="label">Fino a</span>
        <input className="input" type="number" min={0} max={60} inputMode="numeric" style={{ width: 90 }}
          value={text} onChange={(e) => setText(e.target.value)} onBlur={commit}
          onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }} aria-label="Giorni prima del colloquio" />
        <span>giorni prima</span>
      </label>
      <div className="small muted">
        Le nuove prenotazioni restano possibili fino a 2 giorni prima. Con 0 i genitori possono cambiare fino al giorno stesso.
        {local ? ' Demo senza server: non viene salvato.' : ' Salvato su Supabase.'}
      </div>
    </div>
  );
}

/** «Le maestre vedono solo i propri bambini»: sì/no, applicato dal database (regole RLS). */
function MaestreSoloPropri({ local, mode }: { local: boolean; mode: AssignMode }) {
  const [own, setOwn] = useTeacherOwnKids();
  const whose = mode === 'kid' ? 'i bambini a lei assegnati' : 'i bambini delle classi a lei assegnate';
  return (
    <div className="card">
      <h2>Cosa vedono le maestre</h2>
      <label className="row" style={{ gap: 10, alignItems: 'flex-start', cursor: 'pointer' }}>
        <input type="checkbox" checked={own} onChange={(e) => setOwn(e.target.checked)} style={{ marginTop: 3 }} />
        <span>
          <b>Le maestre vedono solo i propri bambini</b>
          <div className="small muted">
            {own
              ? `Sì: ogni Insegnante vede solo ${whose}, in Bambini, Presenze, Diario, Colloqui, Panoramica e in tutte le altre pagine. Gli altri bambini non arrivano proprio al suo telefono o computer.`
              : 'No: ogni Insegnante vede tutti i bambini della scuola. Spostare o assegnare colloqui resta comunque possibile solo per i propri bambini.'}
          </div>
        </span>
      </label>
      <div className="small muted">
        Vale per il ruolo Insegnante. Gli Amministratori, e le Insegnanti a cui in Permessi date Fatturazione, Classi o «Inserire e modificare bambini», vedono sempre tutti i bambini.
        {local ? ' Demo senza server: non viene salvato.' : ' Salvato su Supabase.'}
      </div>
    </div>
  );
}
