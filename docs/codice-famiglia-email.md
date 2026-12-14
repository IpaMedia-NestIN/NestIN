# Codice famiglia NestApp via email (Brevo)

NestIN → **Bambini**:

- **Scheda bambino → Accesso a NestApp**: dopo *Genera codice* c'è anche **Invia per email** (oltre a WhatsApp).
- **✉️ Codici NestApp via email** (in alto, solo Amministratore): invio a tutte le famiglie, a una sezione o a una classe.
  Prima dell'invio mostra quante email partiranno e l'elenco delle famiglie **senza email**; alla fine un **report**
  (inviate, senza email, non riuscite) che si può copiare. Fratelli nella stessa famiglia ricevono una sola email.

Il codice in chiaro non è salvato da nessuna parte (solo l'impronta), quindi l'invio massivo **genera un codice nuovo**
per ogni famiglia. Di base scrive solo alle famiglie **senza codice**; la casella "Manda un codice nuovo anche alle
famiglie che hanno già un codice" invalida il codice vecchio (i telefoni già collegati restano collegati) e chiede conferma.
Il codice nuovo si salva **solo se l'email parte**: se l'invio fallisce il codice vecchio resta valido.

Email dei genitori: campi *Email* nel contatto principale e nel secondo contatto (Modifica dati del bambino,
salvati in `kids.info.email` / `email2`). Se mancano si usa l'email dell'intestatario fattura.

## Configurazione (una volta)

La funzione `supabase/functions/family-code-email` manda le email con l'**API transazionale di Brevo**
(non con l'SMTP di Supabase Auth, che serve solo per le email di login/reset).

1. Brevo → **SMTP & API** → scheda **API Keys** → *Generate a new API key* (è diversa dalla SMTP key).
2. Supabase → **Edge Functions → Secrets** → aggiungi:
   - `BREVO_API_KEY` = la chiave API di Brevo
   - `MAIL_FROM` = il mittente verificato in Brevo (lo stesso del reset password: `nestin@ipamedia.it`)
   - `MAIL_FROM_NAME` = nome mostrato, es. `Pingu's English Savona` (facoltativo, predefinito `NestIN`)

Le chiavi non vanno mai nel repository né in chat. Senza segreti NestIN mostra "L'invio email non è ancora configurato".

Limiti del piano gratuito Brevo: 300 email al giorno. Per non finire nello spam conviene un dominio della scuola
autenticato (DKIM/DMARC) invece di un indirizzo gmail.
