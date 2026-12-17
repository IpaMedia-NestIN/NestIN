import { useEffect, useMemo, useState } from 'react';
import { supabase } from '@nestin/shared';
import { Modal } from '../Modal';
import { useStore } from '../store';

type Retention = { retention_notifications_days: number; retention_meetings_months: number; retention_daily_months: number; retention_audit_months: number };
const DEFAULTS: Retention = { retention_notifications_days: 90, retention_meetings_months: 12, retention_daily_months: 24, retention_audit_months: 12 };
const FIELDS: { key: keyof Retention; label: string; unit: string; min: number; max: number }[] = [
  { key: 'retention_notifications_days', label: 'Notifiche (campanelle di NestIN e NestApp)', unit: 'giorni', min: 7, max: 3650 },
  { key: 'retention_meetings_months', label: 'Colloqui passati', unit: 'mesi', min: 1, max: 120 },
  { key: 'retention_daily_months', label: 'Presenze, diario, assenze e pasti', unit: 'mesi', min: 1, max: 120 },
  { key: 'retention_audit_months', label: 'Registro modifiche', unit: 'mesi', min: 1, max: 120 }
];

/**
 * Impostazioni → Conservazione dei dati: per quanto tempo si tengono i dati che invecchiano.
 * Ogni notte il database cancella quelli più vecchi (private.purge_old_data). Fatture e anagrafiche no:
 * quelle si cancellano dalla scheda del bambino.
 */
export function DataRetention({ local }: { local: boolean }) {
  const [val, setVal] = useState<Retention | null>(null);
  const [missing, setMissing] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [log, setLog] = useState(false);
  useEffect(() => {
    if (local || !supabase) return;
    void supabase.from('school_prefs').select('retention_notifications_days, retention_meetings_months, retention_daily_months, retention_audit_months').eq('id', 1).maybeSingle()
      .then(({ data, error }) => { if (error) setMissing(true); else setVal({ ...DEFAULTS, ...(data ?? {}) }); });
  }, [local]);
  const save = async (key: keyof Retention, n: number, min: number, max: number) => {
    if (!val || !supabase) return;
    const v = Math.max(min, Math.min(max, Math.round(n)));
    setVal({ ...val, [key]: v });
    const { error } = await supabase.from('school_prefs').upsert({ id: 1, [key]: v, updated_at: new Date().toISOString() });
    setMsg(error ? { ok: false, text: `Non salvato: ${error.message}` } : { ok: true, text: 'Salvato su Supabase.' });
  };

  return (
    <div className="card">
      <h2>Conservazione dei dati</h2>
      <div className="muted">
        Ogni notte NestIN cancella i dati più vecchi di questi tempi. Fatture, intestatari e anagrafiche non si cancellano
        da soli: a fine frequenza si cancellano dalla scheda del bambino. Tempi da confermare con il consulente privacy.
      </div>
      {local && <div className="small muted">Demo senza server: le impostazioni si salvano solo con l’accesso.</div>}
      {missing && <div className="badge warn" style={{ whiteSpace: 'normal' }}>Manca l’aggiornamento del database (retention_audit): chiedete a chi gestisce NestIN.</div>}
      {val && FIELDS.map((f) => (
        <label key={f.key} className="row between wrap" style={{ gap: 10 }}>
          <span>{f.label}</span>
          <span className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
            <input className="input" type="number" min={f.min} max={f.max} style={{ width: 90 }} defaultValue={val[f.key]}
              onBlur={(e) => { const n = Number(e.target.value); if (Number.isFinite(n) && n !== val[f.key]) void save(f.key, n, f.min, f.max); }} />
            <span className="small muted">{f.unit}</span>
          </span>
        </label>
      ))}
      {msg && <div className={`small ${msg.ok ? 'muted' : ''}`} style={msg.ok ? undefined : { color: 'var(--bad-fg)' }}>{msg.text}</div>}
      {!local && !missing && (
        <div className="row between wrap" style={{ gap: 10, borderTop: '1px solid var(--line)', paddingTop: 12 }}>
          <div className="small muted">Registro modifiche: chi ha inserito, cambiato o cancellato dati di bambini, intestatari, fatture, avvisi di pagamento, classi e personale.</div>
          <button type="button" className="btn outline" onClick={() => setLog(true)}>Apri il registro</button>
        </div>
      )}
      {log && <AuditLog onClose={() => setLog(false)} />}
    </div>
  );
}

type Row = { id: number; at: string; user_name: string | null; table_name: string; op: string; row_key: string | null; kid_id: number | null; fields: string[] | null };
const TABLE_LABEL: Record<string, string> = {
  kids: 'Bambino', kid_payers: 'Intestatario fattura', families: 'Famiglia', invoices: 'Fattura', payment_notices: 'Avviso di pagamento',
  staff: 'Personale', class_kids: 'Classe del bambino', teacher_links: 'Maestra del bambino', enrollments: 'Corso del bambino'
};
const OP_LABEL: Record<string, string> = { INSERT: 'inserito', UPDATE: 'modificato', DELETE: 'cancellato' };
const when = (iso: string) => new Date(iso).toLocaleString('it-IT', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' });

function AuditLog({ onClose }: { onClose: () => void }) {
  const { kids } = useStore();
  const names = useMemo(() => new Map(kids.map((k) => [k.id, k.name])), [kids]);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState('');
  useEffect(() => {
    void supabase!.from('audit_log').select('id, at, user_name, table_name, op, row_key, kid_id, fields').order('at', { ascending: false }).limit(500)
      .then(({ data, error }) => { if (error) setErr(error.message); else setRows((data ?? []) as Row[]); });
  }, []);
  const needle = q.trim().toLowerCase();
  const shown = (rows ?? []).filter((r) => !needle || [r.user_name, TABLE_LABEL[r.table_name], r.kid_id ? names.get(r.kid_id) : '', (r.fields ?? []).join(' ')]
    .some((s) => (s ?? '').toLowerCase().includes(needle)));
  return (
    <Modal open onClose={onClose} title="Registro modifiche" wide>
      <div className="stack" style={{ gap: 10 }}>
        <input className="input" placeholder="Cerca per persona, bambino o tipo di dato" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Cerca nel registro" />
        {err && <div className="badge bad" style={{ whiteSpace: 'normal' }}>{err}</div>}
        {!rows && !err && <div className="muted">Caricamento…</div>}
        {rows && shown.length === 0 && <div className="muted">Nessuna modifica registrata.</div>}
        {shown.map((r) => (
          <div key={r.id} style={{ borderBottom: '1px solid var(--line)', paddingBottom: 6 }}>
            <div className="small muted">{when(r.at)} · {r.user_name ?? '—'}</div>
            <div>
              <b>{TABLE_LABEL[r.table_name] ?? r.table_name}</b> {OP_LABEL[r.op] ?? r.op}
              {r.kid_id ? ` · ${names.get(r.kid_id) ?? `bambino n. ${r.kid_id} (non più presente)`}` : r.row_key && r.table_name !== 'staff' ? ` · n. ${r.row_key}` : ''}
            </div>
            {r.fields && r.fields.length > 0 && <div className="small muted">Campi: {r.fields.join(', ')}</div>}
          </div>
        ))}
        <div className="small muted">Ultime 500 voci. Si salvano solo i campi cambiati, non i valori.</div>
      </div>
    </Modal>
  );
}
