/**
 * Testi di partenza delle informative privacy (art. 13 GDPR), dalle bozze del registro sicurezza.
 * Non sono pubblicati: l'Amministratore li completa in NestIN (Impostazioni → Privacy), li fa
 * rivedere dal consulente privacy e solo allora li pubblica. I campi tra parentesi quadre vanno
 * compilati: finché ce n'è uno l'app non lascia pubblicare.
 *
 * Formato: righe che iniziano con "# " o "## " sono titoli, "- " è un elenco, **testo** è grassetto,
 * una riga vuota separa i paragrafi.
 */
export const PRIVACY_AUDIENCES = ['famiglie', 'personale'] as const;
export type PrivacyAudience = typeof PRIVACY_AUDIENCES[number];

export const PRIVACY_AUDIENCE_LABEL: Record<PrivacyAudience, string> = {
  famiglie: 'Famiglie (NestApp)',
  personale: 'Personale (NestIN)'
};

/** Campi ancora da compilare: testo tra parentesi quadre. */
export const privacyPlaceholders = (text: string): string[] =>
  Array.from(new Set(text.match(/\[[^\]\n]{2,80}\]/g) ?? []));

export const PRIVACY_TEMPLATE: Record<PrivacyAudience, string> = {
  famiglie: `# Informativa sul trattamento dei dati personali per le famiglie

Ai sensi degli articoli 13 e 14 del Regolamento (UE) 2016/679 (GDPR).

Gentili genitori, questa informativa spiega come trattiamo i dati vostri e dei vostri figli quando usate i servizi della scuola, compresa l'app NestApp.

## 1. Titolare del trattamento

[Ragione sociale del titolare], [indirizzo], P. IVA [partita IVA], che gestisce [nome della scuola]. Per qualsiasi richiesta sulla privacy: [email o PEC per la privacy].

## 2. Quali dati trattiamo

- **Bambino**: nome e cognome, data di nascita, sezione e classe, corsi frequentati, presenze, assenze e loro motivo, prenotazioni dei colloqui.
- **Bambino, dati sanitari**: allergie, intolleranze e diete speciali, solo se ce le comunicate.
- **Genitori e intestatari delle fatture**: nome e cognome, codice fiscale, indirizzo, email, telefono, persone delegate al ritiro.
- **Pagamenti**: rette, avvisi di pagamento, fatture emesse e stato dei pagamenti.
- **Uso di NestApp**: codice di accesso della famiglia (salvato solo in forma non leggibile), account tecnico dell'app, indirizzo IP dei tentativi di accesso falliti (cancellato dopo 24 ore), iscrizione alle notifiche del telefono.

## 3. Perché li trattiamo e su quale base

- **Iscrizione, frequenza, cura e sicurezza del bambino** (presenze, deleghe, comunicazioni, colloqui): esecuzione del contratto di iscrizione (art. 6.1.b).
- **Allergie, intolleranze e diete**: [base giuridica da confermare con il consulente, es. consenso esplicito art. 9.2.a].
- **Rette, fatture e adempimenti fiscali**: obbligo di legge (art. 6.1.c).
- **Sicurezza dell'app** (blocco dei tentativi di accesso, registri tecnici): legittimo interesse del titolare a proteggere i dati (art. 6.1.f).
- **Notifiche sul telefono**: vostro consenso, che date attivandole e potete togliere quando volete dall'app (art. 6.1.a).

I dati necessari all'iscrizione e alle fatture sono obbligatori: senza, non possiamo erogare il servizio. Le notifiche sono facoltative.

## 4. Chi vede i dati

- **Personale della scuola** autorizzato e istruito: le maestre vedono i dati dei bambini che seguono, la segreteria anche quelli amministrativi.
- **[Fornitore dell'applicazione NestIN]**, nominato responsabile del trattamento (art. 28).
- **Supabase Inc.**, che ospita database e accessi su server in Irlanda (Unione europea), come sub-responsabile.
- **Cloudflare Inc.**, che pubblica le pagine dell'app, e **Brevo (Sendinblue SAS)**, che invia le email dell'app, come sub-responsabili.
- **Servizi di notifica di Google e Apple**, solo se attivate le notifiche: ricevono il testo del messaggio per consegnarlo al telefono.
- **Agenzia delle Entrate e Sistema di Interscambio** per le fatture elettroniche, e il commercialista della scuola.

Non vendiamo né diffondiamo i dati e non li usiamo per pubblicità.

## 5. Trasferimenti fuori dall'Unione europea

I dati sono conservati nell'Unione europea. Alcuni fornitori hanno sede negli Stati Uniti: l'eventuale accesso dagli USA è coperto dal Data Privacy Framework UE-USA o dalle clausole contrattuali standard della Commissione europea.

## 6. Per quanto tempo li conserviamo

- **Fatture e dati contabili**: 10 anni (art. 2220 codice civile).
- **Anagrafica del bambino e della famiglia**: per la frequenza e [12 mesi] dopo la fine.
- **Presenze, assenze, comunicazioni**: fino alla fine dell'anno scolastico successivo.
- **Colloqui**: [12 mesi].
- **Account e codice NestApp**: fino alla fine della frequenza, o prima se chiedete di disattivarli.
- **Tentativi di accesso falliti**: 24 ore.

## 7. Come proteggiamo i dati

Accesso solo con credenziali personali; ogni persona vede soltanto ciò che le serve; collegamenti cifrati; codici d'accesso salvati solo in forma non leggibile; copie di sicurezza cifrate.

## 8. I vostri diritti

Potete chiedere in qualsiasi momento di accedere ai dati, correggerli, cancellarli, limitarne l'uso, riceverli in un formato leggibile (portabilità), opporvi al trattamento basato sul legittimo interesse e revocare il consenso, senza effetti sul trattamento fatto prima. Per i figli minori i diritti li esercitate voi genitori. Scrivete a [email o PEC per la privacy]: rispondiamo entro un mese.

Se ritenete che il trattamento non sia corretto potete presentare reclamo al Garante per la protezione dei dati personali (www.garanteprivacy.it).
`,
  personale: `# Informativa sul trattamento dei dati personali per il personale

Ai sensi dell'articolo 13 del Regolamento (UE) 2016/679 (GDPR).

Questa informativa riguarda i dati che trattiamo quando usate NestIN, il gestionale della scuola.

## 1. Titolare del trattamento

[Ragione sociale del titolare], [indirizzo], P. IVA [partita IVA]. Per qualsiasi richiesta sulla privacy: [email o PEC per la privacy].

## 2. Quali dati trattiamo

- Nome e cognome, nome utente, email, ruolo (Amministratore o Insegnante), classi e bambini assegnati.
- Foto del profilo, solo se la caricate.
- Dati tecnici di accesso: data e ora degli accessi, indirizzo IP, dispositivo e iscrizione alle notifiche.
- Le operazioni fatte in NestIN sui dati della scuola (per esempio chi ha modificato un dato e quando).

## 3. Perché li trattiamo e su quale base

- **Darvi un account e i permessi giusti per il vostro lavoro**: esecuzione del contratto di lavoro o di collaborazione (art. 6.1.b).
- **Sicurezza dei dati di bambini e famiglie** (accessi, registro delle modifiche): legittimo interesse del titolare e obbligo di adottare misure di sicurezza (art. 6.1.f e art. 32).
- **Notifiche sul dispositivo**: vostro consenso, che date attivandole (art. 6.1.a).

I dati di accesso non sono usati per controllare a distanza l'attività lavorativa.

## 4. Chi vede i dati

- L'Amministratore della scuola.
- **[Fornitore dell'applicazione NestIN]**, responsabile del trattamento (art. 28), e i suoi sub-responsabili: Supabase (server in Irlanda), Cloudflare, Brevo, servizi di notifica di Google e Apple.

## 5. Per quanto tempo li conserviamo

Per la durata del rapporto e [12 mesi] dopo la disattivazione dell'account. Il registro delle modifiche: [12 mesi].

## 6. I vostri diritti

Potete chiedere accesso, rettifica, cancellazione, limitazione, portabilità e opposizione scrivendo a [email o PEC per la privacy], e presentare reclamo al Garante per la protezione dei dati personali (www.garanteprivacy.it).

## 7. Regole per chi usa NestIN

- Le credenziali sono personali: non condividetele e non salvatele su computer di altri.
- Uscite da NestIN quando lasciate un computer condiviso.
- Usate i dati di bambini e famiglie solo per il lavoro della scuola; non copiateli su chat o dispositivi personali.
- I file scaricati (fatture, elenchi) vanno salvati solo nelle cartelle della scuola e cancellati quando non servono più.
- Segnalate subito all'Amministratore ogni sospetto di accesso non autorizzato o perdita di dati.
`
};
