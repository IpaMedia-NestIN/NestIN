import { useCallback, useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { usePref } from '@nestin/shared';
import { PUSH_OFF_PREF, disablePush, enablePush, isIos, pushStatus, type PushStatus } from '../push';
import { InstallSteps } from '../InstallGuide';
import { useInstall } from '../install';


const STATUS: Record<PushStatus, { label: string; cls: string }> = {
  on: { label: 'Attive', cls: 'ok' },
  off: { label: 'Non attive', cls: 'warn' },
  blocked: { label: 'Bloccate', cls: 'bad' },
  'ios-install': { label: 'Serve l’app installata', cls: 'warn' },
  unsupported: { label: 'Non disponibili', cls: 'bad' }
};

/** Stato delle notifiche su questo telefono + pulsante per attivarle o spegnerle. */
export function NotifySettings() {
  const [off, setOff] = usePref<boolean>(PUSH_OFF_PREF, false);
  const [st, setSt] = useState<PushStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const refresh = useCallback(() => { void pushStatus(off).then(setSt); }, [off]);
  useEffect(() => {
    refresh();
    // Se il genitore cambia il permesso dalle impostazioni del telefono e torna qui.
    const vis = () => { if (document.visibilityState === 'visible') refresh(); };
    document.addEventListener('visibilitychange', vis);
    return () => document.removeEventListener('visibilitychange', vis);
  }, [refresh]);

  const turnOn = async () => {
    setBusy(true); setMsg(null);
    const err = await enablePush();
    if (!err) setOff(false);
    setBusy(false);
    setMsg(err ? { ok: false, text: err } : { ok: true, text: 'Notifiche attive su questo telefono.' });
    setSt(err ? await pushStatus(true) : 'on');
  };
  const turnOff = async () => {
    setBusy(true); setMsg(null);
    await disablePush();
    setOff(true);
    setBusy(false);
    setSt('off');
    setMsg({ ok: true, text: 'Notifiche spente. Potete riattivarle quando volete.' });
  };

  return (
    <section className="pcard" style={{ padding: 18, gap: 10 }} aria-labelledby="notif-h">
      <div className="row between">
        <h2 id="notif-h" style={{ fontSize: 20 }}>🔔 Notifiche</h2>
        {st && <span className={`badge ${STATUS[st].cls}`}>{STATUS[st].label}</span>}
      </div>
      <div className="small muted">Promemoria 2 giorni prima del colloquio, conferma della prenotazione e avvisi della scuola. Valgono per questo telefono.</div>
      {st === 'on' && <button className="pbtn outline" disabled={busy} onClick={turnOff}>{busy ? 'Attendere…' : 'Disattiva notifiche'}</button>}
      {st === 'off' && <button className="pbtn primary" disabled={busy} onClick={turnOn}>{busy ? 'Attivo…' : 'Attiva notifiche'}</button>}
      {st === 'ios-install' && <div className="small">Su iPhone le notifiche arrivano solo se NestApp è installata sulla schermata Home e aperta da lì: seguite la guida qui sotto.</div>}
      {st === 'unsupported' && <div className="small">Questo browser non riceve notifiche. Usate Chrome su Android, o su iPhone con l’app aggiunta alla schermata Home (da Safari, Chrome, Firefox o Edge).</div>}
      {st === 'blocked' && (
        <div className="small" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div>Le notifiche sono state bloccate. Per sbloccarle:</div>
          {isIos() ? (
            <div>Aprite <b>Impostazioni</b> dell’iPhone → <b>Notifiche</b> → <b>NestApp</b> → attivate <b>Consenti notifiche</b>.</div>
          ) : (
            <div>
              Se usate l’app installata: <b>Impostazioni</b> del telefono → <b>App</b> → <b>NestApp</b> → <b>Notifiche</b> → attivate.<br />
              Se usate Chrome: toccate l’icona a sinistra dell’indirizzo → <b>Autorizzazioni</b> → <b>Notifiche</b> → <b>Consenti</b>.
            </div>
          )}
          <div>Poi tornate qui e toccate <b>Attiva notifiche</b>.</div>
          <button className="pbtn outline" onClick={refresh}>Ho sbloccato, controlla di nuovo</button>
        </div>
      )}
      {msg && <div className={`badge ${msg.ok ? 'ok' : 'bad'}`} role="status" style={{ whiteSpace: 'normal' }}>{msg.text}</div>}
    </section>
  );
}

/** Pagina "App e notifiche": notifiche, installazione sul telefono, guida alla prenotazione. */
export function Impostazioni() {
  const nav = useNavigate();
  const loc = useLocation();
  const inst = useInstall();
  return (
    <>
      <button type="button" className="back" onClick={() => (loc.key === 'default' ? nav('/') : nav(-1))}>← Indietro</button>
      <h2 style={{ fontSize: 22 }}>App e notifiche</h2>
      <NotifySettings />
      <section className="pcard" style={{ padding: 18, gap: 10 }} aria-labelledby="app-h">
        <div className="row between">
          <h2 id="app-h" style={{ fontSize: 20 }}>📲 App sul telefono</h2>
          <span className={`badge ${inst.installed ? 'ok' : 'warn'}`}>{inst.installed ? 'Installata' : 'Non installata'}</span>
        </div>
        <InstallSteps />
      </section>
      <button className="pcard" style={{ textAlign: 'left', flexDirection: 'row', alignItems: 'center', gap: 12 }} onClick={() => nav('/guida')}>
        <span style={{ fontSize: 24 }} aria-hidden>📖</span>
        <span><b>Come si prenota il colloquio</b><br /><span className="small muted">La guida passo passo.</span></span>
      </button>
    </>
  );
}
