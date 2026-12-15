# Backup del database NestIN

Il piano free di Supabase non fa backup scaricabili. Li fa GitHub Actions, con due workflow:

| Workflow | Quando | Cosa fa |
|---|---|---|
| **Backup database** (`backup-db.yml`) | ogni notte (02:30 UTC, GitHub può ritardare di qualche ora) e a mano | esporta, **cifra**, salva 30 giorni negli artifact e **prova il ripristino** |
| **Ripristino database** (`restore-db.yml`) | solo a mano | rimette un backup su un progetto Supabase **nuovo** |

Gli script sono in `scripts/backup/` e funzionano anche da un computer con `pg_dump` 17, `age`, `jq` e `curl`.

## Cosa c'è in un backup

- `app.dump`: schemi `public` e `private` completi: tabelle, dati, funzioni, trigger, regole RLS e permessi.
- `auth.dump`: gli account (`auth.users`, `auth.identities`), con le password cifrate come sono: dopo un
  ripristino tutti entrano con la password di prima.
- `extras.sql`: quello che vive negli schemi di Supabase e il dump normale perde: il trigger
  `on_auth_password_changed` su `auth.users`, il bucket `avatars` e le sue regole, le tabelle in
  realtime, il lavoro pg_cron del promemoria colloqui.
- `storage/`: i file delle foto profilo (solo se sono impostati `SUPABASE_URL` e `SUPABASE_SERVICE_KEY`).
- `counts.tsv` e `manifest.txt`: righe per tabella, data, versioni.

Non ci sono: le Edge Functions (sono nel repository, `supabase/functions`), i loro secrets (chiavi Brevo
ecc.) e le impostazioni di Auth (SMTP, template email, URL di redirect, rate limit), da rifare a mano.

## Perché è sicuro (GDPR)

Il file contiene dati di minori e delle famiglie e il repository è pubblico: gli artifact si possono
scaricare. Per questo il backup è cifrato con **age** usando una **chiave pubblica**: GitHub può solo
chiudere il lucchetto, non aprirlo. La chiave privata che lo apre ce l'ha solo chi gestisce i backup,
fuori da GitHub. Anche se qualcuno rubasse i secrets del repository, i backup restano illeggibili.

I file in chiaro esistono solo per pochi minuti sul runner di GitHub (macchina usa e getta) e vengono
cancellati alla fine. Gli artifact si cancellano da soli dopo 30 giorni, come previsto dal registro dei
trattamenti.

## Da fare una volta (circa 10 minuti)

### 1. Crea la coppia di chiavi age sul tuo computer

Installa age:
- **Windows**: apri PowerShell e scrivi `winget install FiloSottile.age`
- **Mac**: `brew install age`

Poi crea la chiave:

```
age-keygen -o nestin-backup-chiave.txt
```

Stampa una riga `Public key: age1...`: è la **chiave pubblica**, va su GitHub.
Il file `nestin-backup-chiave.txt` contiene la **chiave privata** (`AGE-SECRET-KEY-1...`):

- copiane il contenuto nel tuo password manager (es. una nota sicura "NestIN backup");
- tienine una seconda copia in un posto diverso (chiavetta in cassaforte o stampa su carta);
- **non** metterla su GitHub, in email o in chat. Se la perdi, i backup non si aprono più.

Consigliato: una seconda chiave per una persona di fiducia o per la copia d'emergenza. Basta mettere
più chiavi pubbliche, una per riga: ciascuna delle chiavi private apre il backup.

### 2. Prendi la stringa di connessione del database

In Supabase: **Connect** (in alto) → **Session pooler** → copia la stringa (porta 5432, utente
`postgres.<ref del progetto>`) e metti al posto di `[YOUR-PASSWORD]` la password del database
(*Project Settings → Database → Reset database password* se non la ricordi).
La "Direct connection" non va bene: i runner di GitHub non hanno IPv6.

### 3. Inseriscile su GitHub

Repository → **Settings → Secrets and variables → Actions**:

- scheda **Secrets** → *New repository secret*: `SUPABASE_DB_URL` = la stringa del punto 2
- scheda **Variables** → *New repository variable*: `BACKUP_AGE_RECIPIENTS` = la chiave pubblica `age1...`

Facoltativo, per salvare anche le foto profilo:
- Variable `SUPABASE_URL` = `https://<ref del progetto>.supabase.co`
- Secret `SUPABASE_SERVICE_KEY` = chiave *secret* (`sb_secret_...`) da *Project Settings → API Keys*

### 4. Prova

**Actions → Backup database → Run workflow**. Dopo 3-5 minuti il riepilogo del run deve dire
"✅ Backup salvato" e "✅ Prova di ripristino riuscita, N tabelle controllate, 0 diverse".

Finché i secrets mancano il run è **rosso** apposta: vuol dire che non esiste nessun backup.

### 5. Prova ad aprire un backup (una volta)

Scarica l'artifact dal run (in fondo alla pagina del run, *Artifacts*), estrai lo zip e:

```
age --decrypt -i nestin-backup-chiave.txt -o nestin.tar.gz nestin-AAAAMMGG-HHMM.tar.gz.age
tar -xzf nestin.tar.gz
```

Se escono `app.dump`, `auth.dump`, `manifest.txt`… la chiave privata è quella giusta.

## La prova di ripristino di ogni notte

Dopo aver salvato il backup cifrato, il workflow avvia sul runner un Supabase locale vuoto (stessa
versione di Postgres), ci ripristina il backup con `scripts/backup/restore.sh` e confronta le righe di
ogni tabella con quelle del database vero. Se qualcosa non torna il run diventa rosso e GitHub
manda un'email; il backup resta comunque salvato.

## Ripristino

Si ripristina **sempre su un progetto Supabase nuovo e vuoto**: lo script si ferma se trova tabelle o
account, così non può sovrascrivere il database in uso. Serve anche per spostare NestIN su un altro
account Supabase.

1. Crea il progetto nuovo (stessa versione di Postgres, 17) e prendi la sua stringa *Session pooler*.
2. Su GitHub aggiungi, **solo per il tempo del ripristino**:
   - Secret `RESTORE_DB_URL` = stringa del progetto nuovo
   - Secret `BACKUP_AGE_KEY` = il contenuto della chiave privata (riga `AGE-SECRET-KEY-1...`)
   - per le foto: Variable `RESTORE_SUPABASE_URL` e Secret `RESTORE_SERVICE_KEY` del progetto nuovo
3. **Actions → Ripristino database → Run workflow**: numero del run di backup da usare (si legge
   nell'indirizzo, `/actions/runs/NUMERO`) e la parola `RIPRISTINA`.
4. Alla fine il log deve dire "RIPRISTINO RIUSCITO" e "0 diverse".
5. **Cancella subito** i secrets `BACKUP_AGE_KEY`, `RESTORE_DB_URL` e `RESTORE_SERVICE_KEY`.

Dal proprio computer è lo stesso script:

```
RESTORE_DB_URL='postgresql://...' AGE_KEY_FILE=nestin-backup-chiave.txt \
  bash scripts/backup/restore.sh nestin-AAAAMMGG-HHMM.tar.gz.age
```

Dopo il ripristino, a mano:
- pubblicare le Edge Functions (`supabase/functions`) e rimettere i loro secrets (Brevo ecc.);
- `private.call_push` contiene l'indirizzo di `push-send` del progetto vecchio: aggiornarlo;
- il promemoria pg_cron riparte nel progetto nuovo: spegnerlo nel vecchio, o le famiglie ricevono
  due notifiche;
- impostazioni di Auth (SMTP Brevo, template, URL di redirect, rate limit);
- `VITE_SUPABASE_URL` / `VITE_SUPABASE_KEY` delle app (Cloudflare e GitHub) e `SUPABASE_DB_URL`
  di questo repository, così i backup ripartono dal progetto nuovo.

Gli utenti dovranno rientrare (le sessioni aperte non vengono copiate).

## Conservare un backup più a lungo

Gli artifact durano 30 giorni. Prima di un cambio importante (es. la migrazione) scarica il file
`.age` e tienilo in un posto con accesso limitato: resta cifrato, si apre solo con la chiave privata.

## Migrazione su un altro progetto (es. nuovo account)

Workflow **Migrazione database** (`migrate-db.yml`): esporta dal progetto vecchio (`SUPABASE_DB_URL`) e
ripristina subito nel nuovo con gli stessi script, senza passare da un file cifrato. Poi aggiorna in
`private.call_push` l'indirizzo di `push-send`, pubblica le Edge Functions (se c'è il secret
`SUPABASE_ACCESS_TOKEN` dell'account nuovo) e spegne il promemoria pg_cron nel vecchio.

1. Su GitHub: Secret `RESTORE_DB_URL` (Session pooler del nuovo), Variable `RESTORE_SUPABASE_URL`,
   Secret `RESTORE_SERVICE_KEY` (foto) e, facoltativo, Secret `SUPABASE_ACCESS_TOKEN`.
2. **Actions → Migrazione database → Run workflow**, scrivi `MIGRA`.
3. Restano a mano: secrets delle Edge Functions (Brevo), impostazioni Auth, chiavi delle app.
4. Alla fine cancella `RESTORE_*` e `SUPABASE_ACCESS_TOKEN`, e metti in `SUPABASE_DB_URL` il nuovo
   progetto così i backup notturni ripartono da lì.
