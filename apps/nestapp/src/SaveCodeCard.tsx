import { useEffect, useState } from 'react';
import { usePref } from '@nestin/shared';

/**
 * Promemoria "Salvate il codice" dopo l'accesso con il codice famiglia.
 * Il codice resta solo in memoria finché la pagina è aperta (nel database c'è solo l'impronta):
 * serve di nuovo dopo l'installazione su iPhone o su un altro telefono, quindi conviene salvarlo.
 * "Fatto" è salvato sull'account della famiglia (user_prefs), così non ricompare.
 */
let usedCode: string | null = null;
/**
 * Codice con cui si è entrati in questa apertura (solo in memoria, resta anche dopo "Fatto, l'ho salvato"):
 * il percorso guidato lo mette nel link da aprire in Safari/Chrome e lo copia prima dell'installazione su iPhone.
 */
let loginCode: string | null = null;
export const setLoginCode = (code: string | null) => { loginCode = code; };
export const lastLoginCode = () => loginCode;
const listeners = new Set<() => void>();
export function rememberUsedCode(code: string | null) {
  usedCode = code;
  listeners.forEach((l) => l());
}

export function SaveCodeCard() {
  const [code, setCode] = useState(usedCode);
  const [saved, setSaved] = usePref<boolean>('codiceSalvato', false);
  const [hidden, setHidden] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    const l = () => setCode(usedCode);
    listeners.add(l);
    return () => { listeners.delete(l); };
  }, []);

  if (!code || saved || hidden) return null;
  const text = `Codice famiglia NestApp: ${code}`;
  const canShare = typeof navigator.share === 'function';
  const copy = async () => {
    try { await navigator.clipboard.writeText(code); setMsg('Codice copiato: incollatelo nelle Note o in una chat con voi stessi.'); }
    catch { setMsg('Non riesco a copiarlo: scrivetelo a mano, è qui sopra.'); }
  };
  const share = async () => {
    try { await navigator.share({ text }); setMsg('Fatto!'); } catch { /* annullato */ }
  };
  const done = () => { setSaved(true); rememberUsedCode(null); };

  return (
    <div className="pcard" role="status" style={{ padding: 14, gap: 8, marginBottom: 12 }}>
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'start', gap: 8 }}>
        <b>Salvate il codice famiglia</b>
        <button type="button" className="linkish" aria-label="Chiudi" onClick={() => setHidden(true)}>✕</button>
      </div>
      <div className="small">
        Il vostro codice è <b style={{ fontFamily: 'ui-monospace, monospace', letterSpacing: 2 }}>{code}</b>.
        Vi servirà dopo aver installato l’app o per entrare da un altro telefono.
      </div>
      <div className="row wrap" style={{ gap: 8 }}>
        {canShare && <button type="button" className="pbtn outline" onClick={share}>Salva o invia…</button>}
        <button type="button" className="pbtn outline" onClick={copy}>Copia codice</button>
        <button type="button" className="pbtn primary" onClick={done}>Fatto, l’ho salvato</button>
      </div>
      {msg && <div className="small muted">{msg}</div>}
    </div>
  );
}
