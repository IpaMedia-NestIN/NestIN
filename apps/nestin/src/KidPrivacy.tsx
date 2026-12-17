import { useState } from 'react';
import { downloadErrorText, isAdmin, saveFile, supabase, useCloud } from '@nestin/shared';

/** Tabelle con i dati di un bambino, filtrate per bambino o per famiglia. */
const BY_KID = ['kid_payers', 'enrollments', 'class_kids', 'teacher_links', 'attendance', 'diary_entries', 'diary_flags', 'family_absences',
  'meal_absences', 'fee_status', 'payment_notices', 'billing_plans', 'billing_extra_kids', 'invoices'] as const;
const BY_FAMILY = ['family_notifications', 'notice_replies'] as const;

/**
 * Raccoglie tutti i dati di un bambino e della sua famiglia (accesso e portabilità, art. 15 e 20 GDPR)
 * in un unico file JSON leggibile. Legge con i permessi dell'Amministratore.
 */
async function exportKid(kidId: number): Promise<{ data: Record<string, unknown>; name: string }> {
  const db = supabase!;
  const kid = await db.from('kids').select('*').eq('id', kidId).maybeSingle();
  if (kid.error || !kid.data) throw new Error('Bambino non trovato.');
  const familyId = kid.data.family_id as number | null;
  const out: Record<string, unknown> = {
    esportato_il: new Date().toISOString(),
    nota: 'Dati personali del bambino e della famiglia conservati in NestIN (art. 15 e 20 GDPR).',
    bambino: kid.data
  };
  if (familyId) {
    const fam = await db.from('families').select('id, payer, created_at').eq('id', familyId).maybeSingle();
    out.famiglia = fam.data ?? null;
  }
  for (const t of BY_KID) {
    const r = await db.from(t).select('*').eq('kid_id', kidId);
    out[t] = r.error ? { errore: r.error.message } : r.data;
  }
  const slots = await db.from('meeting_slots').select('date, time, mins, teacher_name, booking_status, booking_note, booked_at').eq('booking_kid_id', kidId);
  out.colloqui = slots.error ? { errore: slots.error.message } : slots.data;
  if (familyId) {
    for (const t of BY_FAMILY) {
      const r = await db.from(t).select('*').eq('family_id', familyId);
      out[t] = r.error ? { errore: r.error.message } : r.data;
    }
  }
  return { data: out, name: String(kid.data.name ?? `bambino-${kidId}`) };
}

const slug = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase();

/**
 * Scheda del bambino → "Privacy" (solo Amministratore collegato): esporta tutti i dati in un file
 * o li cancella (fine frequenza o richiesta della famiglia). Le fatture emesse restano 10 anni.
 */
export function KidPrivacy({ kidId, kidName, onErased }: { kidId: number; kidName: string; onErased: () => void }) {
  const cloud = useCloud();
  const [busy, setBusy] = useState<'export' | 'erase' | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [typed, setTyped] = useState('');
  if (!isAdmin(cloud) || !supabase) return null;

  const doExport = async () => {
    setBusy('export'); setMsg(null);
    try {
      const { data, name } = await exportKid(kidId);
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      await saveFile(blob, `dati-${slug(name)}-${new Date().toISOString().slice(0, 10)}.json`);
      setMsg({ ok: true, text: 'File pronto. Consegnatelo alla famiglia e poi cancellatelo dal computer.' });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error && e.message === 'Bambino non trovato.' ? e.message : downloadErrorText(e) });
    }
    setBusy(null);
  };
  const doErase = async () => {
    setBusy('erase'); setMsg(null);
    const { data, error } = await supabase!.rpc('admin_erase_kid', { p_kid: kidId });
    setBusy(null);
    if (error) {
      setMsg({ ok: false, text: error.code === 'PGRST202' ? 'Manca l’aggiornamento del database (erase_kid): chiedete a chi gestisce NestIN.' : error.message });
      return;
    }
    const r = (data ?? {}) as { family_erased?: boolean; invoices_kept?: number };
    window.alert(`Dati di ${kidName} cancellati.${r.family_erased ? ' Cancellati anche la famiglia e l’accesso a NestApp.' : ''}${r.invoices_kept ? ` Restano ${r.invoices_kept} fatture emesse, da conservare 10 anni.` : ''}`);
    onErased();
  };
  const sure = typed.trim().toLowerCase() === kidName.trim().toLowerCase();

  return (
    <div className="card" style={{ gap: 10 }}>
      <h3 style={{ margin: 0 }}>Privacy</h3>
      <div className="small muted">
        Su richiesta della famiglia: esportate tutti i dati in un file, oppure cancellateli a fine frequenza.
        Le fatture già emesse restano, perché vanno conservate 10 anni.
      </div>
      <div className="row wrap" style={{ gap: 8 }}>
        <button type="button" className="btn outline" disabled={!!busy} onClick={doExport}>{busy === 'export' ? 'Preparo…' : 'Esporta i dati'}</button>
        {!confirm && <button type="button" className="btn ghost" style={{ color: 'var(--bad-fg)' }} disabled={!!busy} onClick={() => setConfirm(true)}>Cancella i dati…</button>}
      </div>
      {confirm && (
        <div className="stack" style={{ gap: 8, border: '1px solid var(--bad-fg)', borderRadius: 12, padding: 12 }}>
          <b>Cancellazione definitiva</b>
          <div className="small">
            Spariscono il bambino, presenze, corsi, classi, rette, avvisi di pagamento, intestatario e i colloqui prenotati.
            Se la famiglia non ha altri figli, anche il codice e l’account NestApp. Non si può annullare: prima, se serve, esportate i dati.
          </div>
          <label className="small" htmlFor="erase-name">Per confermare scrivete il nome: <b>{kidName}</b></label>
          <input id="erase-name" className="input" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
          <div className="row wrap" style={{ gap: 8 }}>
            <button type="button" className="btn" style={{ background: 'var(--bad-fg)', color: '#fff' }} disabled={!sure || !!busy} onClick={doErase}>
              {busy === 'erase' ? 'Cancello…' : 'Cancella definitivamente'}
            </button>
            <button type="button" className="btn ghost" onClick={() => { setConfirm(false); setTyped(''); }}>Annulla</button>
          </div>
        </div>
      )}
      {msg && <div className={`badge ${msg.ok ? 'ok' : 'bad'}`} role="status" style={{ whiteSpace: 'normal' }}>{msg.text}</div>}
    </div>
  );
}
