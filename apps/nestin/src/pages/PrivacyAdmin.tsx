import { useEffect, useState } from 'react';
import {
  PRIVACY_AUDIENCES, PRIVACY_AUDIENCE_LABEL, PRIVACY_TEMPLATE, PrivacyText, loadPrivacyNotice, loadPrivacyStats, privacyPlaceholders, publishPrivacy,
  type PrivacyAudience, type PrivacyNotice, type PrivacyStats
} from '@nestin/shared';
import { Modal } from '../Modal';

const itDate = (iso: string) => new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Rome' }).format(new Date(iso));

/**
 * Impostazioni → Informative privacy. L'Amministratore scrive (o completa la bozza) e pubblica
 * l'informativa per famiglie e personale. Ogni pubblicazione è una nuova versione: chi entra in
 * NestApp o NestIN deve confermare di averla letta. Le versioni pubblicate non si cancellano.
 */
export function PrivacyAdmin({ local }: { local: boolean }) {
  const [notices, setNotices] = useState<Partial<Record<PrivacyAudience, PrivacyNotice | null>>>({});
  const [stats, setStats] = useState<PrivacyStats[]>([]);
  const [edit, setEdit] = useState<PrivacyAudience | null>(null);
  const reload = () => {
    void Promise.all(PRIVACY_AUDIENCES.map(async (a) => [a, await loadPrivacyNotice(a)] as const)).then((r) => setNotices(Object.fromEntries(r)));
    void loadPrivacyStats().then(setStats);
  };
  useEffect(() => { if (!local) reload(); }, [local]);

  return (
    <div className="card">
      <h2>Informative privacy</h2>
      <div className="muted">
        Il testo che famiglie e personale devono leggere prima di usare le app. Dopo ogni pubblicazione, al primo accesso
        tutti confermano di averlo letto. Prima di pubblicare fate rivedere il testo al consulente privacy della scuola.
      </div>
      {local && <div className="small muted">Demo senza server: l’informativa si pubblica solo con l’accesso.</div>}
      {!local && PRIVACY_AUDIENCES.map((a) => {
        const n = notices[a];
        const s = stats.find((x) => x.audience === a);
        return (
          <div key={a} className="row between wrap" style={{ gap: 10, borderTop: '1px solid var(--line)', paddingTop: 12 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <b>{PRIVACY_AUDIENCE_LABEL[a]}</b>
              {n === undefined ? <span className="small muted">Caricamento…</span>
                : n ? <span className="small">Versione {n.version} del {itDate(n.publishedAt)}{s ? ` · letta da ${s.acked} su ${s.total}` : ''}</span>
                  : <span className="small"><span className="badge warn">Non pubblicata</span> nessuno deve ancora confermarla</span>}
            </div>
            <button type="button" className="btn outline" onClick={() => setEdit(a)}>{n ? 'Modifica' : 'Prepara e pubblica'}</button>
          </div>
        );
      })}
      {edit && <PrivacyEditor audience={edit} current={notices[edit] ?? null} onClose={() => setEdit(null)} onPublished={() => { setEdit(null); reload(); }} />}
    </div>
  );
}

function PrivacyEditor({ audience, current, onClose, onPublished }: {
  audience: PrivacyAudience; current: PrivacyNotice | null; onClose: () => void; onPublished: () => void;
}) {
  const [text, setText] = useState(current?.body ?? PRIVACY_TEMPLATE[audience]);
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const missing = privacyPlaceholders(text);
  const same = current && current.body.trim() === text.trim();
  const publish = async () => {
    const what = current ? `la versione ${current.version + 1}` : 'la prima versione';
    if (!window.confirm(`Pubblicare ${what} dell’informativa per ${PRIVACY_AUDIENCE_LABEL[audience].toLowerCase()}? Tutti dovranno confermare di averla letta.`)) return;
    setBusy(true); setErr(null);
    const r = await publishPrivacy(audience, text);
    setBusy(false);
    if (r.error) setErr(r.error); else onPublished();
  };
  return (
    <Modal open onClose={onClose} title={`Informativa: ${PRIVACY_AUDIENCE_LABEL[audience]}`} wide>
      <div className="stack" style={{ gap: 12 }}>
        <div className="row" style={{ gap: 8 }}>
          <button type="button" className={`btn ${preview ? 'outline' : 'primary'}`} onClick={() => setPreview(false)}>Testo</button>
          <button type="button" className={`btn ${preview ? 'primary' : 'outline'}`} onClick={() => setPreview(true)}>Anteprima</button>
        </div>
        {preview ? <div className="card" style={{ maxHeight: '55vh', overflowY: 'auto' }}><PrivacyText body={text} /></div> : (
          <>
            <div className="small muted">«# » e «## » all’inizio della riga fanno un titolo, «- » un elenco, **testo** il grassetto. Una riga vuota separa i paragrafi.</div>
            <textarea className="input" rows={18} value={text} onChange={(e) => setText(e.target.value)} style={{ fontFamily: 'inherit', lineHeight: 1.45 }} aria-label="Testo dell’informativa" />
          </>
        )}
        {missing.length > 0 && (
          <div className="badge warn" style={{ whiteSpace: 'normal' }}>
            Da completare prima di pubblicare: {missing.join(', ')}
          </div>
        )}
        {err && <div className="badge bad" role="alert" style={{ whiteSpace: 'normal' }}>{err}</div>}
        <div className="row wrap" style={{ gap: 8 }}>
          <button type="button" className="btn primary" disabled={busy || missing.length > 0 || !!same || text.trim().length < 50} onClick={publish}>
            {busy ? 'Pubblico…' : current ? `Pubblica la versione ${current.version + 1}` : 'Pubblica'}
          </button>
          {!current && <button type="button" className="btn ghost" onClick={() => setText(PRIVACY_TEMPLATE[audience])}>Ricomincia dalla bozza</button>}
          <button type="button" className="btn ghost" onClick={onClose}>Chiudi senza pubblicare</button>
        </div>
        <div className="small muted">Le versioni pubblicate restano salvate e non si cancellano: servono come prova di cosa è stato mostrato e quando.</div>
      </div>
    </Modal>
  );
}
