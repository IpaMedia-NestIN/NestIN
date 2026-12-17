import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { PrivacyText, loadPrivacyNotice, type PrivacyNotice } from '@nestin/shared';

const itDate = (iso: string) => new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Rome' }).format(new Date(iso));

/** Account → Privacy: l'informativa pubblicata dalla scuola e come esercitare i propri diritti. */
export function Privacy() {
  const nav = useNavigate();
  const [notice, setNotice] = useState<PrivacyNotice | null | undefined>(undefined);
  useEffect(() => { void loadPrivacyNotice('famiglie').then(setNotice); }, []);
  return (
    <section className="pcard" style={{ padding: 20, gap: 14 }} aria-label="Informativa privacy">
      {notice === undefined ? <div className="muted">Caricamento…</div>
        : notice ? (
          <>
            <PrivacyText body={notice.body} />
            <div className="small muted">Versione {notice.version} del {itDate(notice.publishedAt)}</div>
          </>
        ) : <div className="muted">La scuola non ha ancora pubblicato l’informativa nell’app. Potete chiederla in segreteria.</div>}
      <button type="button" className="pbtn outline" onClick={() => nav(-1)}>Indietro</button>
    </section>
  );
}
