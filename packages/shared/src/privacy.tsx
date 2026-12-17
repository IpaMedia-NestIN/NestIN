import { Fragment, useCallback, useEffect, useState, type ReactNode } from 'react';
import { supabase, useCloud } from './cloud';
import type { PrivacyAudience } from './privacyText';

export * from './privacyText';

/**
 * Informative privacy pubblicate dall'Amministratore (tabella privacy_notices, una riga per versione)
 * e conferme di lettura (privacy_acks). Il testo pubblicato è leggibile anche senza accesso.
 */
export type PrivacyNotice = { audience: PrivacyAudience; version: number; body: string; publishedAt: string };

export async function loadPrivacyNotice(audience: PrivacyAudience): Promise<PrivacyNotice | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.from('privacy_notices').select('audience, version, body, published_at')
    .eq('audience', audience).order('version', { ascending: false }).limit(1).maybeSingle();
  if (error || !data) return null;
  return { audience, version: data.version as number, body: data.body as string, publishedAt: data.published_at as string };
}

export async function hasAckedPrivacy(audience: PrivacyAudience, version: number): Promise<boolean> {
  if (!supabase) return true;
  const { data, error } = await supabase.from('privacy_acks').select('version').eq('audience', audience).eq('version', version).limit(1);
  // Se la tabella non c'è ancora (migrazione non eseguita) non si blocca nessuno.
  if (error) return true;
  return (data?.length ?? 0) > 0;
}

export async function ackPrivacy(audience: PrivacyAudience, version: number): Promise<string | null> {
  if (!supabase) return null;
  const { error } = await supabase.from('privacy_acks').upsert({ audience, version }, { onConflict: 'user_id,audience,version', ignoreDuplicates: true });
  return error ? 'Non riesco a salvare la conferma. Riprovate tra poco.' : null;
}

/** Pubblica una nuova versione (solo Amministratore): chi entra dovrà confermarla di nuovo. */
export async function publishPrivacy(audience: PrivacyAudience, body: string): Promise<{ version?: number; error?: string }> {
  if (!supabase) return { error: 'Serve il collegamento al server.' };
  const last = await loadPrivacyNotice(audience);
  const version = (last?.version ?? 0) + 1;
  const { error } = await supabase.from('privacy_notices').insert({ audience, version, body: body.trim() });
  if (error) return { error: error.code === '42501' ? 'Solo l’Amministratore può pubblicare l’informativa.' : `Pubblicazione non riuscita: ${error.message}` };
  return { version };
}

export type PrivacyStats = { audience: PrivacyAudience; version: number; publishedAt: string; acked: number; total: number };
export async function loadPrivacyStats(): Promise<PrivacyStats[]> {
  if (!supabase) return [];
  const { data } = await supabase.rpc('privacy_ack_stats');
  return ((data ?? []) as { audience: PrivacyAudience; version: number; published_at: string; acked: number; total: number }[])
    .map((r) => ({ audience: r.audience, version: r.version, publishedAt: r.published_at, acked: Number(r.acked), total: Number(r.total) }));
}

/**
 * Serve la conferma di lettura? Finché l'Amministratore non pubblica un'informativa non blocca nessuno.
 * `enabled` false (demo, utente non ancora pronto) = nessun controllo.
 */
export function usePrivacyGate(audience: PrivacyAudience, enabled: boolean) {
  const cloud = useCloud();
  const [state, setState] = useState<{ need: boolean; notice: PrivacyNotice | null }>({ need: false, notice: null });
  useEffect(() => {
    if (!enabled || !supabase || !cloud.userId) { setState({ need: false, notice: null }); return; }
    let alive = true;
    void (async () => {
      const n = await loadPrivacyNotice(audience);
      if (!n) { if (alive) setState({ need: false, notice: null }); return; }
      const ok = await hasAckedPrivacy(audience, n.version);
      if (alive) setState({ need: !ok, notice: n });
    })();
    return () => { alive = false; };
  }, [audience, enabled, cloud.userId]);
  const ack = useCallback(async () => {
    if (!state.notice) return null;
    const err = await ackPrivacy(audience, state.notice.version);
    if (!err) setState((s) => ({ ...s, need: false }));
    return err;
  }, [audience, state.notice]);
  return { need: state.need, notice: state.notice, ack };
}

/** Grassetto **così** dentro una riga. */
function inline(text: string): ReactNode {
  return text.split(/(\*\*[^*]+\*\*)/g).map((p, i) =>
    p.startsWith('**') && p.endsWith('**') ? <strong key={i}>{p.slice(2, -2)}</strong> : <Fragment key={i}>{p}</Fragment>);
}

/** Mostra il testo dell'informativa (titoli, paragrafi, elenchi, grassetto). */
export function PrivacyText({ body }: { body: string }) {
  const blocks: ReactNode[] = [];
  let list: string[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) { blocks.push(<p key={blocks.length} style={{ margin: 0 }}>{inline(para.join(' '))}</p>); para = []; }
    if (list.length) { blocks.push(<ul key={blocks.length} style={{ margin: 0, paddingLeft: 22, display: 'flex', flexDirection: 'column', gap: 4 }}>{list.map((l, i) => <li key={i}>{inline(l)}</li>)}</ul>); list = []; }
  };
  for (const raw of body.split('\n')) {
    const line = raw.trim();
    if (!line) { flush(); continue; }
    if (line.startsWith('# ')) { flush(); blocks.push(<h2 key={blocks.length} style={{ margin: 0, fontSize: 22 }}>{line.slice(2)}</h2>); continue; }
    if (line.startsWith('## ')) { flush(); blocks.push(<h3 key={blocks.length} style={{ margin: '6px 0 0', fontSize: 17 }}>{line.slice(3)}</h3>); continue; }
    if (line.startsWith('- ')) { if (para.length) flush(); list.push(line.slice(2)); continue; }
    if (list.length) flush();
    para.push(line);
  }
  flush();
  return <div style={{ display: 'flex', flexDirection: 'column', gap: 10, lineHeight: 1.5, textAlign: 'left' }}>{blocks}</div>;
}

const itDate = (iso: string) => new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Rome' }).format(new Date(iso));

/**
 * Schermata a tutta pagina: l'informativa e il pulsante "Ho letto". È una presa visione, non un consenso:
 * i consensi facoltativi (es. notifiche) si danno a parte.
 */
export function PrivacyGateScreen({ notice, onAck, onLogout, variant }: {
  notice: PrivacyNotice;
  onAck: () => Promise<string | null>;
  onLogout?: () => void;
  variant: 'nestin' | 'nestapp';
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const btn = variant === 'nestapp' ? 'pbtn' : 'btn';
  const confirm = async () => { setBusy(true); setErr(await onAck()); setBusy(false); };
  return (
    <div style={{ minHeight: variant === 'nestin' ? '100vh' : undefined, flex: 1, display: 'flex', justifyContent: 'center', padding: 16, background: variant === 'nestin' ? 'var(--cream, #F8F4EC)' : undefined, overflowY: 'auto' }}>
      <div className={variant === 'nestapp' ? 'pcard' : 'card'} style={{ width: 'min(720px, 100%)', gap: 16, padding: 24, alignSelf: 'flex-start' }}>
        <div className="small muted">
          {notice.version > 1 ? 'L’informativa privacy è stata aggiornata' : 'Prima di continuare, leggete l’informativa privacy'} · versione {notice.version} del {itDate(notice.publishedAt)}
        </div>
        <PrivacyText body={notice.body} />
        {err && <div className="badge bad" role="alert" style={{ whiteSpace: 'normal' }}>{err}</div>}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, position: 'sticky', bottom: 0, background: 'inherit', paddingTop: 8 }}>
          <button type="button" className={`${btn} primary`} disabled={busy} onClick={confirm}>{busy ? 'Salvo…' : 'Ho letto l’informativa'}</button>
          {onLogout && <button type="button" className={`${btn} ghost`} onClick={onLogout}>Esci</button>}
        </div>
      </div>
    </div>
  );
}

/** Link "Informativa privacy" (anche prima dell'accesso): apre il testo pubblicato in un riquadro. */
export function PrivacyLink({ audience, variant, label = 'Informativa privacy' }: { audience: PrivacyAudience; variant: 'nestin' | 'nestapp'; label?: string }) {
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState<PrivacyNotice | null | undefined>(undefined);
  useEffect(() => {
    if (!open || notice !== undefined) return;
    void loadPrivacyNotice(audience).then(setNotice);
  }, [open, notice, audience]);
  const btn = variant === 'nestapp' ? 'pbtn' : 'btn';
  return (
    <>
      <button type="button" className="linkish" onClick={() => setOpen(true)}>{label}</button>
      {open && (
        <div role="dialog" aria-modal="true" aria-label="Informativa privacy" onClick={() => setOpen(false)}
          style={{ position: 'fixed', inset: 0, zIndex: 100, background: 'rgba(23,48,94,.45)', display: 'flex', justifyContent: 'center', alignItems: 'flex-start', padding: 16, overflowY: 'auto' }}>
          <div className={variant === 'nestapp' ? 'pcard' : 'card'} onClick={(e) => e.stopPropagation()}
            style={{ width: 'min(720px, 100%)', gap: 14, padding: 24, margin: 'auto 0' }}>
            {notice === undefined ? <div className="muted">Caricamento…</div>
              : notice ? <><PrivacyText body={notice.body} /><div className="small muted">Versione {notice.version} del {itDate(notice.publishedAt)}</div></>
                : <div className="muted">L’informativa non è ancora stata pubblicata. Chiedetela alla segreteria della scuola.</div>}
            <button type="button" className={`${btn} outline`} onClick={() => setOpen(false)}>Chiudi</button>
          </div>
        </div>
      )}
    </>
  );
}
