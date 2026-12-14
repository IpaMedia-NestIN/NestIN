# NestIN

Piattaforma per la gestione di Asili Nido e Scuole Materne, divisa in due applicazioni.

| App | Per chi | Cartella | Porta |
| --- | --- | --- | --- |
| **NestIN** | Segreteria e maestre | `apps/nestin` | 5173 |
| **NestApp** | Genitori (mobile) | `apps/nestapp` | 5174 |
| `@nestin/shared` | Tipi, dati finti, tema grafico | `packages/shared` | – |

> **Stato: demo con dati finti, collegata a Supabase.** Senza login le app funzionano come prima: dati di esempio
> in memoria, e colloqui e fatture emesse nel `localStorage` del browser (NestIN e NestApp aperte nello stesso browser
> sullo stesso indirizzo si aggiornano a vicenda). Con il pulsante **☁ Accedi**:
> - il **gestore** (NestIN) legge e salva su Supabase fatture, listino corsi, iscrizioni e dati di fatturazione;
> - la **famiglia** (NestApp) vede solo le proprie fatture, da qualsiasi dispositivo e in tempo reale.
> Se Supabase non risponde si torna ai dati del browser. Dettagli e regole di accesso in [`supabase/README.md`](supabase/README.md).
> Cliente di riferimento per la demo: Pingu's English, Savona (SV).

## Demo online

Le due app sono pubblicate su Cloudflare Workers (un progetto per app, radice `apps/nestin` e `apps/nestapp`, configurazione in `wrangler.jsonc`), sul dominio `ipamedia.it`:

- NestIN (personale): `https://nestin.ipamedia.it/`
- NestApp (famiglie): `https://nestapp.ipamedia.it/`

Il dominio è gestito su Cloudflare (DNS, inoltro email `info@ipamedia.it`); le email delle app partono da Brevo con il dominio autenticato. Il workflow `.github/workflows/pages.yml` pubblica ancora una copia su GitHub Pages.

## Avvio

```bash
npm install
cp .env.example .env.local   # opzionale: collega le app in locale a Supabase
npm run dev:nestin    # http://localhost:5173
npm run dev:nestapp   # http://localhost:5174
npm run build         # build di produzione di entrambe
npm run typecheck
```

## NestIN (maestre e segreteria)

Selettore "Accedi come" in alto a destra: **Segreteria** vede tutto, **Maestra** solo le schermate operative.

- Panoramica (sezioni Farm/Jungle/Ocean, giornata, da fare, menù)
- Presenze per sezione, Diario della giornata (maestre)
- Pasti (assenze → pasti da preparare, costi, diete, lista spesa) – solo segreteria
- Bambini (ricerca e scheda), Comunicazioni (invio a tutti o a una sezione)
- Rette e Economico – solo segreteria

## NestApp (genitori)

Per ora è visibile **solo la Prenotazione colloqui** (le altre sezioni sono pronte ma nascoste: `SECTIONS_APP` in
`apps/nestapp/src/App.tsx`). Il genitore vede gli orari liberi della maestra del figlio, prenota e aspetta la conferma.

- Accesso con il **codice famiglia** dato dalla scuola (generato in NestIN, scheda del bambino); resta salvato sul telefono.
- **Notifiche**: popup per attivarle, promemoria 2 giorni prima del colloquio e avviso alla conferma della maestra.
- Installabile (manifest + service worker): su iPhone *Condividi → Aggiungi alla schermata Home*.
- Senza codice si può aprire la demo con i dati di esempio.

## Struttura

```
packages/shared/src   data.ts (dati finti), types.ts, utils.ts, theme.css, BrandMark.tsx
apps/nestin/src       store.tsx (stato in memoria), App.tsx, pages/
apps/nestapp/src      store.tsx (stato in memoria), App.tsx, pages/
```

Quando arriverà il database, i `store.tsx` sono l'unico punto da sostituire con chiamate API
(es. Supabase) e `packages/shared/src/data.ts` diventa il seed.

## Logo

Il logo della scuola (Pingu's English) è in `packages/shared/src/logo.png` ed è usato da `<BrandMark />` in entrambe le app.
Favicon e icone (`apps/*/public/*.png`, manifest di NestApp) sono generate dallo stesso logo rotondo.

## Identità grafica

Blu notte `#17305E`, giallo sole `#F4C430`, crema `#F8F4EC`; sezioni Farm ambra, Jungle verde, Ocean azzurro.
Titoli Baloo 2, testo Nunito Sans.
