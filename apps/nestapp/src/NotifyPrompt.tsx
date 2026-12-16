import { useEffect, useState } from 'react';
import { IosShareStep, useCloud, usePref } from '@nestin/shared';
import { detectDevice, openInstallGuide } from './install';
import { PUSH_OFF_PREF, enablePush, permission, prefetchVapid, pushSupport } from './push';

const LATER_DAYS = 7;
/** Apre il popup da altri punti dell'app (es. dopo una prenotazione). */
export const openNotifyPrompt = () => window.dispatchEvent(new Event('nestapp:notify'));

/** true se conviene proporre le notifiche (non ancora attivate e non bloccate). */
export const notifyWanted = (): boolean => {
  const sup = pushSupport();
  return sup === 'ios-install' || (sup === 'ok' && permission() === 'default');
};

/**
 * Popup "Vuoi un promemoria 2 giorni prima del colloquio?".
 * Sul computer compare da solo alla prima apertura dopo l'accesso (e di nuovo dopo 7 giorni se si sceglie "Non ora").
 * Su iPhone (Safari, Chrome, Firefox o Edge: il browser si riconosce) spiega prima come aggiungere l'app alla schermata Home: senza, iOS non manda notifiche.
 */
export function NotifyPrompt() {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const sup = pushSupport();

  useEffect(() => {
    if (pushSupport() === 'ok') prefetchVapid();
  }, []);
  /** "Non ora" è salvato sull'account della famiglia (Supabase), non nel browser. */
  const [later, setLater] = usePref<number>('notifichePiuTardi', 0);
  const [, setOff] = usePref<boolean>(PUSH_OFF_PREF, false);
  const cloud = useCloud();
  useEffect(() => {
    if (cloud.role !== 'family') return;
    // Sul telefono ci pensa il percorso guidato (Onboarding.tsx); da solo il popup compare solo sul computer.
    if (detectDevice().device !== 'desktop') return;
    if (notifyWanted() && Date.now() - later > LATER_DAYS * 86400000) {
      const t = setTimeout(() => setOpen(true), 800);
      return () => clearTimeout(t);
    }
  }, [cloud.role, later]);
  useEffect(() => {
    const on = () => { setMsg(null); setOpen(true); };
    window.addEventListener('nestapp:notify', on);
    return () => window.removeEventListener('nestapp:notify', on);
  }, []);

  if (!open) return null;
  const notNow = () => { setLater(Date.now()); setOpen(false); };
  const enable = async () => {
    setBusy(true);
    const err = await enablePush();
    if (!err) setOff(false);
    setBusy(false);
    setMsg(err ? { ok: false, text: err } : { ok: true, text: 'Fatto! Riceverete un promemoria 2 giorni prima del colloquio.' });
    if (!err) setTimeout(() => setOpen(false), 1800);
  };

  return (
    <div className="sheet-back" role="dialog" aria-modal="true" aria-labelledby="notify-title" onClick={(e) => { if (e.target === e.currentTarget) notNow(); }}>
      <div className="sheet">
        <div style={{ fontSize: 34 }} aria-hidden>🔔</div>
        <h2 id="notify-title">Attivate le notifiche?</h2>
        {sup === 'ios-install' ? (
          <>
            <div>Su iPhone le notifiche arrivano solo se NestApp è sulla schermata Home. Ci vuole un attimo:</div>
            <ol className="ios-steps">
              <li><IosShareStep browser={detectDevice().browser} /></li>
              <li>Scorrete e scegliete <b>Aggiungi alla schermata Home</b>, poi <b>Aggiungi</b>.</li>
              <li>Aprite NestApp dall’icona sulla Home, rientrate con il codice e toccate <b>Attiva notifiche</b>.</li>
            </ol>
            <button className="pbtn primary" onClick={() => { notNow(); openInstallGuide(); }}>Apri la guida completa</button>
            <button className="pbtn outline" onClick={notNow}>Più tardi</button>
          </>
        ) : sup === 'unsupported' ? (
          <>
            <div>Questo browser non riceve notifiche. Provate con Chrome su Android, o su iPhone con l’app aggiunta alla schermata Home.</div>
            <button className="pbtn primary" onClick={notNow}>Ok</button>
          </>
        ) : (
          <>
            <div>Vi avvisiamo <b>2 giorni prima del colloquio</b> e quando la prenotazione è confermata. Niente pubblicità.</div>
            {msg && <div className={`badge ${msg.ok ? 'ok' : 'bad'}`} role="status" style={{ whiteSpace: 'normal' }}>{msg.text}</div>}
            <button className="pbtn primary" disabled={busy} onClick={enable}>{busy ? 'Attivo…' : 'Attiva notifiche'}</button>
            <button className="pbtn outline" onClick={notNow}>Non ora</button>
          </>
        )}
      </div>
    </div>
  );
}
