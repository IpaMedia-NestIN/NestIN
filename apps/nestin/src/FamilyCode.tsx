import { useEffect, useState } from 'react';
import { SCHOOL, familyCodeEmail, familyCodes, firstName, isAdmin, teachersOfKid, useClasses, useCloud, type FamilyCodeEmailResult, type FamilyCodeStatus } from '@nestin/shared';

const NESTAPP_URL = 'https://nestapp.ipamedia.it/';
const GUIDE_URL = `${NESTAPP_URL}#/guida`;
const when = (iso: string) => new Date(iso).toLocaleString('it-IT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/**
 * Scheda del bambino → "Accesso a NestApp" (solo Amministratore collegato).
 * Genera il codice famiglia da consegnare ai genitori: con quel codice NestApp si apre sul loro bambino.
 * Il codice si vede solo appena creato (nel database resta l'impronta); rigenerarlo annulla il precedente.
 */
/** "K7MQ3XPA" → "K7MQ-3XPA", come lo vede il genitore in NestApp. */
const fmt = (c: string) => (c.length === 8 ? `${c.slice(0, 4)}-${c.slice(4)}` : c);

/**
 * Cellulare italiano dal "Contatto principale" (es. "Mamma · 340 000 0001") nel formato internazionale senza + (393400000001).
 * Senza un numero riconoscibile WhatsApp chiede a chi mandarlo.
 */
export function waPhone(contatto: string | undefined): string | null {
  const digits = (contatto ?? '').replace(/[^\d+]/g, '').replace(/^\+/, '').replace(/^00/, '');
  if (/^393\d{8,9}$/.test(digits)) return digits;
  if (/^3\d{8,9}$/.test(digits)) return `39${digits}`;
  return null;
}

/** "Giulia" → "la maestra Giulia"; "Elena", "Giulia" → "le maestre Elena e Giulia"; nessuna → "la maestra". */
export function teacherPhrase(names: string[]): string {
  const n = names.map((x) => x.trim()).filter(Boolean);
  if (n.length === 0) return 'la maestra';
  if (n.length === 1) return `la maestra ${n[0]}`;
  return `le maestre ${n.slice(0, -1).join(', ')} e ${n[n.length - 1]}`;
}

/** "Anna Rossi", "Marco Rossi" → "Anna e Marco" (fratelli nello stesso messaggio). */
export function kidsFirstNames(names: string[]): string {
  const n = [...new Set(names.map((x) => firstName(x)).filter(Boolean))];
  return n.length <= 1 ? (n[0] ?? '') : `${n.slice(0, -1).join(', ')} e ${n[n.length - 1]}`;
}

/** Segnaposto che la funzione "family-code-email" sostituisce con il codice generato sul server. */
export const CODE_TOKEN = '{{CODICE}}';
export const CODE_SHOWN_TOKEN = '{{CODICE_VISIBILE}}';

/**
 * Messaggio pronto per i genitori: link che entra da solo, codice da salvare, guida all'installazione.
 * Solo emoji di un carattere (niente 1️⃣ con selettori): arrivano intere su ogni WhatsApp e nelle email.
 * kidName può essere il nome completo o i nomi dei fratelli già pronti ("Anna e Marco").
 * Per l'email: via 'email' e il codice può essere il segnaposto (CODE_TOKEN / CODE_SHOWN_TOKEN).
 */
export function familyMessage(
  kidName: string, code: string, teachers: string[] = [],
  opts: { via?: 'whatsapp' | 'email'; shown?: string; names?: string } = {}
): string {
  const c = opts.shown ?? fmt(code);
  const who = opts.names ?? firstName(kidName);
  const email = opts.via === 'email';
  return [
    `Ciao! Siamo ${SCHOOL.short} 👋`,
    `Ecco l’accesso a *NestApp*, l’app della scuola per prenotare il colloquio di ${who} con ${teacherPhrase(teachers)}.`,
    '',
    `🔗 Aprite questo link${email ? ' dal telefono' : ''}, l’app entra da sola:`,
    `${NESTAPP_URL}#/?codice=${code}`,
    '',
    `🔑 Il vostro codice famiglia è: *${c}*`,
    email
      ? `Conservate questa email (o copiate il codice nelle Note del telefono): serve per entrare dopo aver installato l’app o da un altro telefono.`
      : `Salvatelo sul telefono (fissate questo messaggio o copiatelo nelle Note): serve per entrare dopo aver installato l’app o da un altro telefono.`,
    '',
    `📲 Come installare l’app e prenotare il colloquio:`,
    GUIDE_URL,
    '',
    `Il codice vale per tutta la famiglia, anche sul telefono dell’altro genitore. Per favore non giratelo ad altri.`
  ].join('\n');
}

/** Oggetto dell'email con il codice. */
export const familyEmailSubject = (names: string) => `NestApp: l’accesso per il colloquio di ${names}`;

/** Email valide del bambino (contatto principale e secondo contatto). */
export const kidEmails = (k: { email?: string; email2?: string }): string[] =>
  [...new Set([k.email, k.email2].map((e) => (e ?? '').trim().toLowerCase()).filter((e) => /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(e)))];

/** Esito di un invio per email in parole semplici (null = inviata). */
export function emailOutcome(r: FamilyCodeEmailResult): string | null {
  if (r.sent) return null;
  if (r.error) return r.error;
  if (r.skipped === 'no_email') return 'Nessuna email dei genitori nella scheda.';
  if (r.skipped === 'config') return 'L’invio email non è ancora configurato sul server (Brevo).';
  if (r.skipped === 'has_code') return 'Ha già un codice: saltata.';
  if (r.failed) return `Email non partita: ${r.failed}`;
  return 'Email non inviata.';
}

/**
 * Link che apre WhatsApp con il messaggio scritto (l'invio lo fa chi preme "Invia").
 * Si usa api.whatsapp.com/send e non wa.me: il reindirizzamento di wa.me rovina le emoji (arrivano come "�").
 * È il link per il telefono: lì apre direttamente l'app WhatsApp.
 */
export function waSendLink(phone: string | null, text: string): string {
  return `https://api.whatsapp.com/send?${phone ? `phone=${phone}&` : ''}text=${encodeURIComponent(text)}`;
}

/** Sul computer: WhatsApp Web direttamente sulla chat, senza la pagina "Apri l'app / Continua su WhatsApp Web". */
export function waWebLink(phone: string | null, text: string): string {
  return `https://web.whatsapp.com/send?${phone ? `phone=${phone}&` : ''}text=${encodeURIComponent(text)}`;
}

/** Sul computer: l'app WhatsApp installata (Windows/Mac), che si usa già aperta senza aprire schede nel browser. */
export function waAppLink(phone: string | null, text: string): string {
  return `whatsapp://send?${phone ? `phone=${phone}&` : ''}text=${encodeURIComponent(text)}`;
}

/**
 * Nome fisso della scheda. Nota: WhatsApp Web si isola dalla pagina che lo apre (Cross-Origin-Opener-Policy),
 * quindi il browser non riesce a riusare la scheda e ne apre una nuova a ogni invio. Senza schede: App WhatsApp.
 */
const WA_WINDOW = 'nestin-whatsapp';
const WA_PREF = 'nestin.whatsappComputer';
type WaTarget = 'web' | 'app';
const isPhone = () => typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
const loadWaTarget = (): WaTarget => {
  try { return localStorage.getItem(WA_PREF) === 'app' ? 'app' : 'web'; } catch { return 'web'; }
};

/** Apre WhatsApp nel modo giusto per il dispositivo (vedi i link sopra). */
export function openWhatsApp(phone: string | null, text: string, target: WaTarget) {
  if (isPhone()) { window.location.href = waSendLink(phone, text); return; }
  if (target === 'app') { window.location.href = waAppLink(phone, text); return; }
  const w = window.open(waWebLink(phone, text), WA_WINDOW);
  if (w) w.focus(); else window.location.href = waWebLink(phone, text);
}

export function FamilyCode({ kidId, kidName, contatto, emails = [] }: { kidId: number; kidName: string; contatto?: string; emails?: string[] }) {
  const cloud = useCloud();
  const cls = useClasses();
  const [st, setSt] = useState<FamilyCodeStatus | null>(null);
  const [code, setCode] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  /** Invio per email del codice appena generato: null = non ancora, '' = inviata, altrimenti l'errore */
  const [mail, setMail] = useState<{ busy: boolean; msg: string | null; to?: string[] }>({ busy: false, msg: null });
  const [waTarget, setWaTarget] = useState<WaTarget>(loadWaTarget);
  const admin = isAdmin(cloud);

  useEffect(() => {
    setCode(null); setErr(null); setSt(null); setCopied(false); setMail({ busy: false, msg: null });
    if (!admin) return;
    let alive = true;
    void familyCodes({ action: 'status', kidIds: [kidId] }).then((r) => {
      if (!alive) return;
      if (r.error) setErr(r.error); else setSt(r.status?.[0] ?? null);
    });
    return () => { alive = false; };
  }, [kidId, admin]);

  if (!admin) return null;
  const has = !!st?.createdAt;
  const link = code ? `${NESTAPP_URL}#/?codice=${code}` : '';
  const generate = async () => {
    if (has && !window.confirm('Il codice attuale smetterà di funzionare per i nuovi accessi (i telefoni già collegati restano collegati). Continuare?')) return;
    setBusy(true); setErr(null);
    const r = await familyCodes({ action: 'generate', kidId });
    setBusy(false);
    if (r.error || !r.code) { setErr(r.error ?? 'Non riesco a generare il codice.'); return; }
    setCode(r.code);
    setMail({ busy: false, msg: null });
    setSt((s) => ({ kidId, familyId: s?.familyId ?? null, createdAt: new Date().toISOString(), lastUsedAt: null }));
  };
  const teacherNames = teachersOfKid(cls, kidId).map((id) => cls.teachers.find((t) => t.id === id)?.name ?? '').filter(Boolean);
  const message = code ? familyMessage(kidName, code, teacherNames) : '';
  const phone = waPhone(contatto);
  const sendMail = async () => {
    if (!code) return;
    setMail({ busy: true, msg: null });
    const r = await familyCodeEmail({
      kidIds: [kidId], code, subject: familyEmailSubject(firstName(kidName)),
      text: familyMessage(kidName, CODE_TOKEN, teacherNames, { via: 'email', shown: CODE_SHOWN_TOKEN })
    });
    setMail({ busy: false, msg: emailOutcome(r) ?? '', to: r.to });
  };
  const chooseWaTarget = (t: WaTarget) => {
    setWaTarget(t);
    try { localStorage.setItem(WA_PREF, t); } catch { /* ignore */ }
  };
  const phoneDevice = isPhone();
  const copy = async () => {
    try { await navigator.clipboard.writeText(message); setCopied(true); } catch { /* ignore */ }
  };

  return (
    <div style={{ borderTop: '1px solid var(--line-soft)', paddingTop: 12 }}>
      <div className="label">Accesso a NestApp (genitori)</div>
      <div className="small muted" style={{ marginBottom: 8 }}>
        {has
          ? <>Codice creato il {when(st!.createdAt!)}{st!.lastUsedAt ? `, ultimo accesso il ${when(st!.lastUsedAt)}` : ', non ancora usato'}. Vale per tutti i figli della famiglia.</>
          : 'Nessun codice ancora. Generalo e consegnalo ai genitori: con il codice l’app si apre sul loro bambino.'}
      </div>
      {code && (
        <div className="card" style={{ padding: 14, gap: 8, background: 'var(--warn-bg)', border: 0, marginBottom: 8 }}>
          <div className="small">Codice da consegnare (si vede solo ora):</div>
          <div style={{ fontSize: 30, fontWeight: 800, letterSpacing: 4, fontFamily: 'ui-monospace, monospace' }}>{fmt(code)}</div>
          <div className="small" style={{ wordBreak: 'break-all' }}>Link diretto: {link}</div>
          <div className="row wrap" style={{ gap: 8 }}>
            <button className="btn small" onClick={() => openWhatsApp(phone, message, waTarget)} style={{ background: '#1f8f4e', borderColor: '#1f8f4e', color: '#fff' }}>
              Invia su WhatsApp
            </button>
            {emails.length > 0 && (
              <button className="btn outline small" disabled={mail.busy || mail.msg === ''} onClick={sendMail}>
                {mail.busy ? 'Invio…' : mail.msg === '' ? '✓ Email inviata' : 'Invia per email'}
              </button>
            )}
            <button className="btn outline small" onClick={copy}>{copied ? '✓ Copiato' : 'Copia messaggio'}</button>
          </div>
          {mail.msg === '' && <div className="small">Email inviata a {mail.to?.join(', ')}.</div>}
          {mail.msg && <div className="badge bad" style={{ whiteSpace: 'normal' }}>{mail.msg}</div>}
          {emails.length === 0 && <div className="small muted">Per mandarlo anche per email aggiungete l’email dei genitori con “Modifica dati”.</div>}
          <div className="small muted">
            {phone
              ? <>WhatsApp si apre sulla chat del contatto principale ({contatto}): controllate il messaggio e premete Invia.</>
              : 'Nessun cellulare nel contatto principale: WhatsApp vi chiederà a chi mandarlo.'}
          </div>
          {!phoneDevice && (
            <div className="small row wrap" style={{ gap: 12, alignItems: 'center' }}>
              <span className="muted">Su questo computer usate:</span>
              <label style={{ cursor: 'pointer' }}>
                <input type="radio" name="wa-target" checked={waTarget === 'web'} onChange={() => chooseWaTarget('web')} /> WhatsApp Web (nuova scheda)
              </label>
              <label style={{ cursor: 'pointer' }}>
                <input type="radio" name="wa-target" checked={waTarget === 'app'} onChange={() => chooseWaTarget('app')} /> App WhatsApp (consigliata)
              </label>
              <span className="muted" style={{ flexBasis: '100%' }}>
                {waTarget === 'web'
                  ? 'WhatsApp Web apre una scheda nuova a ogni invio (WhatsApp non permette di riusare quella già aperta). Chiudete le schede vecchie, oppure scegliete App WhatsApp: si apre nell’app già aperta, senza schede.'
                  : 'Il messaggio si apre nell’app WhatsApp del computer, se è installata.'}
              </span>
            </div>
          )}
          <details className="small">
            <summary style={{ cursor: 'pointer' }}>Vedi il messaggio</summary>
            <div style={{ whiteSpace: 'pre-wrap', marginTop: 6, wordBreak: 'break-word' }}>{message}</div>
          </details>
        </div>
      )}
      {err && <div className="badge bad" style={{ whiteSpace: 'normal', marginBottom: 8 }}>{err}</div>}
      <button className="btn" disabled={busy} onClick={generate}>{busy ? 'Genero…' : has ? 'Rigenera codice' : 'Genera codice'}</button>
    </div>
  );
}
