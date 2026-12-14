#!/usr/bin/env bash
# Ripristina un backup di NestIN su un progetto Supabase NUOVO (vuoto).
#
#   RESTORE_DB_URL=postgresql://...  AGE_KEY_FILE=chiave-backup.txt \
#     scripts/backup/restore.sh nestin-AAAAMMGG-HHMM.tar.gz.age
#
# BACKUP può essere: il file cifrato .age (serve AGE_KEY_FILE, la chiave privata),
# un .tar.gz già decifrato, oppure la cartella già estratta.
# Facoltativi, per ricaricare i file dello storage nel progetto nuovo:
#   RESTORE_SUPABASE_URL=https://<ref-nuovo>.supabase.co  RESTORE_SERVICE_KEY=<chiave secret del nuovo>
# PG_BIN = cartella di pg_restore/psql 17 (se non sono nel PATH).
#
# Per sicurezza si ferma se nel database di destinazione ci sono già tabelle in public:
# non sovrascrive mai un database in uso.
set -euo pipefail

SRC=${1:?Uso: restore.sh BACKUP}
: "${RESTORE_DB_URL:?Manca RESTORE_DB_URL (database di destinazione)}"
bin() { if [ -n "${PG_BIN:-}" ]; then echo "$PG_BIN/$1"; else echo "$1"; fi; }
PSQL=$(bin psql); PG_RESTORE=$(bin pg_restore)
q() { "$PSQL" "$RESTORE_DB_URL" -X -q -v ON_ERROR_STOP=1 -At "$@"; }

umask 077
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

case "$SRC" in
  *.age)
    : "${AGE_KEY_FILE:?Manca AGE_KEY_FILE (file con la chiave privata AGE-SECRET-KEY-...)}"
    age --decrypt -i "$AGE_KEY_FILE" -o "$WORK/b.tar.gz" "$SRC"
    tar -C "$WORK" -xzf "$WORK/b.tar.gz"; rm "$WORK/b.tar.gz" ;;
  *.tar.gz) tar -C "$WORK" -xzf "$SRC" ;;
  *) [ -d "$SRC" ] || { echo "Backup non trovato: $SRC" >&2; exit 1; }; cp -R "$SRC/." "$WORK/" ;;
esac
D="$WORK"
for f in app.dump auth.dump extras.sql counts.tsv; do
  [ -f "$D/$f" ] || { echo "Nel backup manca $f" >&2; exit 1; }
done
sed -n '1,4p' "$D/manifest.txt" 2>/dev/null || true

EXISTING=$(q -c "select count(*) from pg_tables where schemaname in ('public', 'private')")
USERS=$(q -c "select count(*) from auth.users")
if [ "$EXISTING" != "0" ] || [ "$USERS" != "0" ]; then
  echo "STOP: il database di destinazione non è vuoto ($EXISTING tabelle in public/private, $USERS account)." >&2
  echo "Il ripristino va fatto su un progetto Supabase nuovo e vuoto." >&2
  exit 1
fi

echo "1/5 Estensioni"
for ext in pg_cron pg_net; do
  if grep -q "$ext " "$D/manifest.txt" 2>/dev/null; then
    q -c "create extension if not exists $ext" || echo "   ATTENZIONE: attiva $ext dal pannello Database → Extensions"
  fi
done

echo "2/5 Account"
"$PG_RESTORE" --dbname "$RESTORE_DB_URL" --data-only --exit-on-error "$D/auth.dump"

echo "3/5 Tabelle dell'app, dati, funzioni e regole RLS"
# Lo schema public e i permessi predefiniti di supabase_admin esistono già in ogni progetto Supabase
# (e non si possono cambiare): si saltano.
"$PG_RESTORE" --list "$D/app.dump" \
  | grep -vE ' SCHEMA - public | (COMMENT|ACL) - SCHEMA public |DEFAULT ACL .* supabase_admin' > "$WORK/app.list"
# Un progetto nuovo dà in automatico TUTTI i permessi ad anon/authenticated sulle tabelle e funzioni
# nuove di public; NestIN ne ha tolti alcuni. Si spengono prima, il backup rimette i suoi (e alla fine
# anche gli stessi permessi automatici), così il risultato è identico all'originale.
for kind in tables sequences functions; do
  q -c "alter default privileges for role postgres in schema public revoke all on $kind from anon, authenticated, service_role"
done
"$PG_RESTORE" --dbname "$RESTORE_DB_URL" --no-owner --exit-on-error --single-transaction \
  --use-list "$WORK/app.list" "$D/app.dump"

echo "4/5 Trigger su auth, storage, realtime, cron"
"$PSQL" "$RESTORE_DB_URL" -X -q -At -v ON_ERROR_STOP=1 -f "$D/extras.sql" > /dev/null

echo "5/5 Controllo righe per tabella"
BAD=0; N=0
while IFS=$'\t' read -r table expected; do
  [ -n "$table" ] || continue
  got=$(q -c "select count(*) from $table" < /dev/null 2>/dev/null || echo "manca")
  N=$((N + 1))
  if [ "$got" != "$expected" ]; then echo "   DIVERSO $table: backup $expected, ripristinato $got"; BAD=$((BAD + 1)); fi
done < "$D/counts.tsv"
echo "   $N tabelle controllate, $BAD diverse"

if [ -d "$D/storage" ] && [ -n "${RESTORE_SUPABASE_URL:-}" ] && [ -n "${RESTORE_SERVICE_KEY:-}" ]; then
  echo "File dello storage"
  HDR=(-H "apikey: $RESTORE_SERVICE_KEY")
  case "$RESTORE_SERVICE_KEY" in eyJ*) HDR+=(-H "Authorization: Bearer $RESTORE_SERVICE_KEY");; esac
  n=0
  while IFS=$'\t' read -r bucket name mime; do
    file="$D/storage/$bucket/$name"
    [ -f "$file" ] || continue
    path=$(jq -rn --arg p "$name" '$p | split("/") | map(@uri) | join("/")')
    if curl -fsS --retry 3 "${HDR[@]}" -H "x-upsert: true" -H "Content-Type: ${mime:-application/octet-stream}" \
      --data-binary @"$file" < /dev/null > /dev/null \
      "${RESTORE_SUPABASE_URL%/}/storage/v1/object/$(jq -rn --arg b "$bucket" '$b|@uri')/$path"; then
      n=$((n + 1))
    else
      echo "   ATTENZIONE: file non caricato: $bucket/$name"
    fi
  done < "$D/storage-objects.tsv"
  echo "   $n file caricati"
elif [ -d "$D/storage" ]; then
  echo "Il backup contiene i file dello storage: per ricaricarli imposta RESTORE_SUPABASE_URL e RESTORE_SERVICE_KEY."
fi

if [ "$BAD" -gt 0 ]; then echo "RIPRISTINO INCOMPLETO" >&2; exit 2; fi
echo "RIPRISTINO RIUSCITO"
