import { useState, type FormEvent } from 'react';
import { SECTIONS, SECTION_IDS, classOfKid, etaDa, showClasses, showSections, useClasses, visibleClasses, type Kid, type Payer } from '@nestin/shared';
import { useStore, type KidDraft } from '../store';
import { payerIssues } from '../fatturaPaCheck';

const CHI = ['Mamma', 'Papà', 'Nonna', 'Nonno', 'Tutore'];

/** "Mamma · 340 000 0001" → chi e telefono (il resto del testo resta in "chi"). */
function splitContatto(c: string | undefined): { chi: string; tel: string } {
  const s = (c ?? '').trim();
  if (!s || s === '—') return { chi: '', tel: '' };
  const i = s.lastIndexOf(' · ');
  if (i >= 0 && /\d/.test(s.slice(i + 3))) return { chi: s.slice(0, i).trim(), tel: s.slice(i + 3).trim() };
  if (/^[\d\s+()./-]+$/.test(s)) return { chi: '', tel: s };
  return { chi: s, tel: '' };
}
const joinContatto = (chi: string, tel: string): string => [chi.trim(), tel.trim()].filter(Boolean).join(' · ');

/**
 * Nuovo bambino o modifica dell'anagrafica (dentro il Modal della pagina Bambini).
 * Serve il permesso "Inserire e modificare bambini" (pagina Permessi), controllato anche dal database.
 */
export function KidForm({ kid, onSaved, onCancel }: { kid?: Kid; onSaved: (id: number) => void; onCancel: () => void }) {
  const { kids, saveKid, can, payers } = useStore();
  const p0: Partial<Payer> = (kid ? payers[kid.id] : undefined) ?? {};
  const cls = useClasses();
  /** Fratelli: bambini che hanno già una famiglia su Supabase (stesso codice NestApp). */
  const families = new Map<number, string[]>();
  for (const k of kids) if (k.familyId != null && k.id !== kid?.id) families.set(k.familyId, [...(families.get(k.familyId) ?? []), k.name]);
  const famOptions = [...families.entries()].sort((a, b) => a[1][0].localeCompare(b[1][0]));
  const ownFamilyOnlyMe = kid?.familyId != null && !families.has(kid.familyId);
  const c1 = splitContatto(kid?.contatto);
  const c2 = splitContatto(kid?.contatto2);
  const [f, setF] = useState({
    name: kid?.name ?? '',
    sec: kid?.sec ?? SECTION_IDS[0],
    nascita: kid?.nascita ?? '',
    cf: kid?.cf ?? '',
    chi1: c1.chi, tel1: c1.tel, chi2: c2.chi, tel2: c2.tel, email1: kid?.email ?? '', email2: kid?.email2 ?? '',
    delega: kid?.delega && kid.delega !== '—' ? kid.delega : '',
    nota: kid?.nota ?? '',
    soloCorsi: !!kid?.soloCorsi,
    /** Famiglia di un fratello scelta qui; null = famiglia propria (quella attuale, se è solo sua) */
    familyId: (kid?.familyId != null && !ownFamilyOnlyMe ? kid.familyId : null) as number | null,
    classId: kid ? classOfKid(cls, kid.id)?.id ?? null : null as number | null,
    pName: p0.name ?? '', pCf: p0.cf ?? '', pAddress: p0.address ?? '', pCap: p0.cap ?? '', pCity: p0.city ?? '', pProv: p0.prov ?? '', pEmail: p0.email ?? ''
  });
  const billing = can('fatturazione');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));

  const withSections = showSections(cls.structure);
  const classes = showClasses(cls.structure) && can('classi') ? visibleClasses(cls) : [];
  const today = new Date().toISOString().slice(0, 10);
  /** Con le classi la sezione non si sceglie: è quella della classe (la si collega in Classi e Maestre). */
  const pickClass = classes.length > 0 && cls.structure !== 'solo_sezioni';
  const chosen = pickClass && f.classId != null ? cls.classes.find((c) => c.id === f.classId) : undefined;
  const sec = chosen?.sec ?? f.sec;
  /** Classi in ordine, raggruppate per sezione colorata quando la scuola ha sezioni e classi. */
  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, 'it', { numeric: true });
  const classGroups: { key: string; label?: string; items: typeof classes }[] = withSections
    ? [...SECTION_IDS.map((id) => ({ key: id, label: SECTIONS[id]?.name ?? id, items: classes.filter((c) => c.sec === id).sort(byName) })),
       { key: '_', label: 'Senza sezione', items: classes.filter((c) => !c.sec || !SECTION_IDS.includes(c.sec)).sort(byName) }]
      .filter((g) => g.items.length > 0)
    : [{ key: 'all', items: [...classes].sort(byName) }];

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!f.name.trim()) { setErr('Scrivete nome e cognome del bambino.'); return; }
    if (pickClass && f.classId == null) { setErr('Scegliete la classe del bambino.'); return; }
    const badMail = [f.email1, f.email2].map((e) => e.trim()).find((e) => e && !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(e));
    if (badMail) { setErr(`L’email “${badMail}” non sembra valida.`); return; }
    setBusy(true); setErr(null);
    // "Famiglia propria": resta quella attuale se è solo sua, altrimenti nessuna (il codice NestApp ne crea una nuova)
    const target = f.familyId ?? (ownFamilyOnlyMe ? kid!.familyId! : null);
    const draft: KidDraft = {
      id: kid?.id, name: f.name, sec, nascita: f.nascita || undefined, cf: f.cf,
      nota: f.nota, contatto: joinContatto(f.chi1, f.tel1), contatto2: joinContatto(f.chi2, f.tel2),
      email: f.email1, email2: f.email2,
      delega: f.delega, soloCorsi: f.soloCorsi,
      familyId: target === (kid?.familyId ?? null) ? undefined : target,
      payer: billing ? {
        ...p0,
        name: f.pName.trim().replace(/\s+/g, ' '), cf: f.pCf.trim().toUpperCase().replace(/\s+/g, ''), address: f.pAddress.trim(),
        cap: f.pCap.trim(), city: f.pCity.trim(), prov: f.pProv.trim().toUpperCase(), email: f.pEmail.trim()
      } : undefined
    };
    const r = await saveKid(draft);
    if ('error' in r) { setErr(r.error); setBusy(false); return; }
    // Classe: solo se cambiata (con "Solo sezioni" la classe segue la sezione da sola)
    const before = kid ? classOfKid(cls, kid.id)?.id ?? null : null;
    if (classes.length && f.classId !== before) {
      if (f.classId != null) cls.setKids(f.classId, [r.id], true);
      else if (before != null) cls.setKids(before, [r.id], false);
    }
    setBusy(false);
    onSaved(r.id);
  };

  return (
    <form className="stack" onSubmit={submit} style={{ gap: 14 }}>
      <label>Nome e cognome
        <input className="input" value={f.name} onChange={(e) => set('name', e.target.value)} required autoComplete="off" placeholder="es. Sofia Ricci" />
      </label>
      <label>Data di nascita
        <input className="input" type="date" max={today} value={f.nascita} onChange={(e) => set('nascita', e.target.value)} />
        <span className="muted small">{f.nascita ? `Età: ${etaDa(f.nascita)}` : kid?.eta && kid.eta !== '—' ? `Età attuale: ${kid.eta} (con la data si aggiorna da sola)` : 'Facoltativa: l’età si calcola da qui.'}</span>
      </label>
      {pickClass && (
        <label>Classe
          <select className="input" value={f.classId ?? ''} required onChange={(e) => set('classId', e.target.value ? Number(e.target.value) : null)}>
            <option value="" disabled>Scegliete la classe</option>
            {classGroups.map((g) => g.label
              ? <optgroup key={g.key} label={g.label}>{g.items.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</optgroup>
              : g.items.map((c) => <option key={c.id} value={c.id}>{c.name}</option>))}
          </select>
          {withSections && (
            <span className="muted small">
              {chosen?.sec ? `Sezione ${SECTIONS[chosen.sec]?.name ?? chosen.sec}: è quella della classe.`
                : chosen ? `Questa classe non ha una sezione: collegatela in Classi e Maestre. Per ora resta ${SECTIONS[f.sec]?.name ?? f.sec}.`
                : 'La sezione è quella della classe.'}
            </span>
          )}
        </label>
      )}
      {withSections && !pickClass && (
        <label>Sezione
          <select className="input" value={f.sec} onChange={(e) => set('sec', e.target.value)}>
            {(SECTION_IDS.includes(f.sec) ? SECTION_IDS : [f.sec, ...SECTION_IDS]).map((id) => <option key={id} value={id}>{SECTIONS[id]?.name ?? id}</option>)}
          </select>
        </label>
      )}
      <fieldset className="stack" style={{ gap: 8, border: 0, padding: 0, margin: 0 }}>
        <legend className="label" style={{ padding: 0, marginBottom: 6 }}>Contatto principale</legend>
        <div className="row wrap" style={{ gap: 8 }}>
          <input className="input" style={{ flex: '1 1 140px' }} list="kid-chi" aria-label="Chi (contatto principale)" placeholder="Mamma, Papà…" value={f.chi1} onChange={(e) => set('chi1', e.target.value)} />
          <input className="input" style={{ flex: '2 1 180px' }} type="tel" inputMode="tel" aria-label="Cellulare (contatto principale)" placeholder="Cellulare" value={f.tel1} onChange={(e) => set('tel1', e.target.value)} />
        </div>
        <input className="input" type="email" inputMode="email" autoComplete="off" aria-label="Email (contatto principale)" placeholder="Email" value={f.email1} onChange={(e) => set('email1', e.target.value)} />
        <span className="muted small">Cellulare ed email servono anche per mandare il codice famiglia (WhatsApp o email).</span>
      </fieldset>
      <fieldset className="stack" style={{ gap: 8, border: 0, padding: 0, margin: 0 }}>
        <legend className="label" style={{ padding: 0, marginBottom: 6 }}>Secondo contatto (facoltativo)</legend>
        <div className="row wrap" style={{ gap: 8 }}>
          <input className="input" style={{ flex: '1 1 140px' }} list="kid-chi" aria-label="Chi (secondo contatto)" placeholder="Papà, Mamma…" value={f.chi2} onChange={(e) => set('chi2', e.target.value)} />
          <input className="input" style={{ flex: '2 1 180px' }} type="tel" inputMode="tel" aria-label="Cellulare (secondo contatto)" placeholder="Cellulare" value={f.tel2} onChange={(e) => set('tel2', e.target.value)} />
        </div>
        <input className="input" type="email" inputMode="email" autoComplete="off" aria-label="Email (secondo contatto)" placeholder="Email" value={f.email2} onChange={(e) => set('email2', e.target.value)} />
      </fieldset>
      <datalist id="kid-chi">{CHI.map((c) => <option key={c} value={c} />)}</datalist>

      <label>Deleghe al ritiro
        <input className="input" value={f.delega} onChange={(e) => set('delega', e.target.value)} placeholder="es. Nonna Maria, Zio Marco" />
      </label>
      <label>Allergie e note
        <textarea className="input" rows={3} value={f.nota} onChange={(e) => set('nota', e.target.value)} placeholder="es. Allergia: latticini" />
        <div className="small muted">Dati sulla salute (allergie, diete) solo se la famiglia li ha comunicati per la sicurezza del bambino. Niente diagnosi o altre informazioni non necessarie.</div>
      </label>

      {(famOptions.length > 0 || kid?.familyId != null) && (
        <label>Fratelli e sorelle
          <select className="input" value={f.familyId ?? ''} onChange={(e) => set('familyId', e.target.value ? Number(e.target.value) : null)}>
            <option value="">{ownFamilyOnlyMe ? 'Famiglia propria (come adesso)' : 'Nessuno: famiglia propria'}</option>
            {famOptions.map(([id, names]) => <option key={id} value={id}>Stessa famiglia di {names.join(', ')}</option>)}
          </select>
          <span className="muted small">Fratelli nella stessa famiglia usano lo stesso codice per NestApp.</span>
        </label>
      )}
      {billing && (
        <fieldset className="stack" style={{ gap: 8, border: 0, padding: 0, margin: 0 }}>
          <legend className="label" style={{ padding: 0, marginBottom: 6 }}>Intestatario fattura</legend>
          <div className="row wrap" style={{ gap: 8 }}>
            <input className="input" style={{ flex: '1 1 180px' }} aria-label="Codice fiscale del bambino" placeholder="Codice fiscale del bambino" autoComplete="off" autoCapitalize="characters" maxLength={16} value={f.cf} onChange={(e) => set('cf', e.target.value)} />
            <button type="button" className="btn outline" disabled={!f.name.trim()} onClick={() => setF((x) => ({ ...x, pName: x.name.trim().replace(/\s+/g, ' ').toLocaleUpperCase('it-IT'), pCf: x.cf.trim().toUpperCase().replace(/\s+/g, '') }))}>Intesta al bambino</button>
          </div>
          <span className="muted small">Come nel gestionale, la fattura si intesta al bambino: “Intesta al bambino” copia nome e codice fiscale qui sotto. L'indirizzo resta quello della famiglia.</span>
          <input className="input" aria-label="Nome e cognome dell'intestatario" placeholder="Nome e cognome (bambino o genitore)" autoComplete="off" value={f.pName} onChange={(e) => set('pName', e.target.value)} />
          <input className="input" aria-label="Codice fiscale dell'intestatario" placeholder="Codice fiscale" autoComplete="off" autoCapitalize="characters" maxLength={16} value={f.pCf} onChange={(e) => set('pCf', e.target.value)} />
          <input className="input" aria-label="Indirizzo" placeholder="Indirizzo (via e numero)" autoComplete="off" value={f.pAddress} onChange={(e) => set('pAddress', e.target.value)} />
          <div className="row wrap" style={{ gap: 8 }}>
            <input className="input" style={{ flex: '1 1 90px' }} aria-label="CAP" placeholder="CAP" inputMode="numeric" maxLength={5} value={f.pCap} onChange={(e) => set('pCap', e.target.value)} />
            <input className="input" style={{ flex: '3 1 160px' }} aria-label="Comune" placeholder="Comune" value={f.pCity} onChange={(e) => set('pCity', e.target.value)} />
            <input className="input" style={{ flex: '1 1 70px' }} aria-label="Provincia" placeholder="Prov." maxLength={2} autoCapitalize="characters" value={f.pProv} onChange={(e) => set('pProv', e.target.value)} />
          </div>
          <input className="input" type="email" aria-label="Email del genitore" placeholder="Email (facoltativa)" autoComplete="off" value={f.pEmail} onChange={(e) => set('pEmail', e.target.value)} />
          {(() => {
            const miss = payerIssues({ name: f.pName, cf: f.pCf, address: f.pAddress, cap: f.pCap, city: f.pCity, prov: f.pProv, denominazione: p0.denominazione });
            return miss.length
              ? <span className="small" style={{ color: 'var(--warn-fg)' }}>Per la fattura elettronica: {miss.join(', ')}. Il PDF si scarica lo stesso.</span>
              : <span className="small" style={{ color: 'var(--ok-fg, inherit)' }}>Dati completi per la fattura elettronica.</span>;
          })()}
          <span className="muted small">Compare come intestatario nella fattura e nell'avviso. Gli avvisi già emessi restano come sono; la fattura usa sempre questi dati.</span>
        </fieldset>
      )}
      {billing && (
        <label className="row" style={{ gap: 10 }}>
          <input type="checkbox" style={{ width: 22, height: 22 }} checked={f.soloCorsi} onChange={(e) => set('soloCorsi', e.target.checked)} />
          <span>Iscritto solo ai corsi (in fattura niente retta di sezione)</span>
        </label>
      )}

      {err && <div className="badge bad" role="alert" style={{ whiteSpace: 'normal' }}>{err}</div>}
      <div className="row wrap" style={{ gap: 10, justifyContent: 'flex-end' }}>
        <button type="button" className="btn ghost" onClick={onCancel} disabled={busy}>Annulla</button>
        <button type="submit" className="btn primary" disabled={busy}>{busy ? 'Salvo…' : kid ? 'Salva' : 'Aggiungi bambino'}</button>
      </div>
    </form>
  );
}
