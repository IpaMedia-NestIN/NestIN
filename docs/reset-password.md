# Reset password ("Ho dimenticato la password?") con Brevo

NestIN (gestionale) ha il link **Ho dimenticato la password?** sotto il pulsante Accedi.
La persona scrive l'email del suo account e riceve un link per scegliere una nuova password.
NestApp non ha password (i genitori entrano con il codice famiglia), quindi lì non serve.

Come funziona nel codice (`packages/shared/src/cloud.ts`):

- `requestPasswordReset(email)` chiama `supabase.auth.resetPasswordForEmail` con `redirectTo` = indirizzo della pagina NestIN.
  La risposta è sempre "se l'indirizzo corrisponde a un account, ti arriva l'email", così non si scopre chi ha un account.
- Al ritorno dal link l'app mostra solo la schermata **Nuova password** (`ResetPasswordScreen`), con le stesse regole
  della password provvisoria (almeno 10 caratteri, lettere e numeri). Il codice del link si usa solo quando si preme
  "Salva e entra" (`verifyOtp` con `token_hash`), così gli antivirus delle caselle email che aprono i link non lo consumano.
- Funziona anche con il link standard di Supabase (`#access_token=…&type=recovery`) e mostra un avviso se il link è scaduto.
- Il trigger `on_auth_password_changed` toglie anche l'eventuale obbligo di cambio password provvisoria.

L'email la manda Supabase. Per usare Brevo va impostato l'SMTP personalizzato nella dashboard Supabase
(le credenziali **non** vanno nel repository né in chat).

## 1. Brevo

1. Brevo → **Senders, Domains & Dedicated IPs** → aggiungi e verifica il mittente (per NestIN: `nestin@ipamedia.it`, dominio `ipamedia.it` già autenticato in Brevo).
   Meglio autenticare il dominio (record DKIM/DMARC) per non finire nello spam.
2. Brevo → **SMTP & API** → scheda **SMTP**: annota *SMTP server* `smtp-relay.brevo.com`, *Port* `587`,
   *Login* (tipo `xxxx@smtp-brevo.com`) e crea una **SMTP key** (è la password).

## 2. Supabase → Authentication → Emails → SMTP Settings

Attiva **Enable custom SMTP** e compila:

| Campo | Valore |
|---|---|
| Sender email | il mittente verificato in Brevo |
| Sender name | `NestIN` (o il nome della scuola) |
| Host | `smtp-relay.brevo.com` |
| Port number | `587` |
| Minimum interval between emails | `60` secondi (predefinito) |
| Username | il *Login* SMTP di Brevo |
| Password | la *SMTP key* di Brevo |

Poi in **Authentication → Rate Limits** si può alzare il limite di email all'ora (con SMTP personalizzato parte da 30).

## 3. Supabase → Authentication → URL Configuration

- **Site URL**: `https://nestin.ipamedia.it/`
- **Redirect URLs** (aggiungi):
  - `https://nestin.ipamedia.it/**`
  - `https://nestapp.ipamedia.it/**`
  - `http://localhost:5173/**` (solo per provare in locale)

## 4. Supabase → Authentication → Emails → Templates → Reset password

**Subject**: `Reimposta la tua password NestIN`

**Body** (HTML):

```html
<div style="font-family:Arial,Helvetica,sans-serif;max-width:520px;margin:0 auto;color:#17305E">
  <h2 style="margin:0 0 12px">Reimposta la tua password</h2>
  <p>Ciao,</p>
  <p>abbiamo ricevuto una richiesta per scegliere una nuova password per il tuo account NestIN ({{ .Email }}).</p>
  <p style="margin:24px 0">
    <a href="{{ .RedirectTo }}?token_hash={{ .TokenHash }}&type=recovery"
       style="background:#17305E;color:#fff;padding:12px 22px;border-radius:999px;text-decoration:none;font-weight:bold">
      Scegli una nuova password
    </a>
  </p>
  <p>Il link vale per un tempo limitato e si può usare una sola volta.</p>
  <p>Se non hai chiesto tu il cambio password, ignora questa email: la tua password resta quella di prima.</p>
  <p style="color:#6b7280;font-size:13px;margin-top:28px">NestIN · email automatica, non rispondere a questo messaggio.</p>
</div>
```

Nota: il link usa `{{ .RedirectTo }}` (l'indirizzo della pagina NestIN da cui è partita la richiesta, se è tra i Redirect URLs;
altrimenti Supabase usa il Site URL) e `{{ .TokenHash }}`. Non usare `{{ .ConfirmationURL }}` con questo modello.

## 5. Prova

Apri NestIN → **Ho dimenticato la password?** → scrivi la tua email → apri il link arrivato → scegli la nuova password → entri.
Se l'email non arriva: Supabase → **Logs → Auth** (errori SMTP) e Brevo → **Transactional → Logs**.
