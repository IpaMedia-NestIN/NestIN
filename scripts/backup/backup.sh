#!/usr/bin/env bash
# Esporta il database Supabase di NestIN in una cartella (NON cifrata: la cifratura la fa il workflow).
#
#   SUPABASE_DB_URL=postgresql://...  scripts/backup/backup.sh CARTELLA
#
# Facoltativi, per copiare anche i file dello storage (foto profilo):
#   SUPABASE_URL=https://<ref>.supabase.co  SUPABASE_SERVICE_KEY=<chiave secret o service_role>
# PG_BIN = cartella di pg_dump/psql 17 (se non sono nel PATH).
#
# Contenuto della cartella:
#   app.dump      schemi public e private: tabelle, dati, funzioni, trigger, regole RLS, permessi
#   auth.dump     account (auth.users, auth.identities), solo dati
#   extras.sql    trigger su auth, bucket e regole dello storage, realtime, pg_cron
#   counts.tsv    righe per tabella, per controllare il ripristino
#   storage/      file dei bucket (solo se ci sono SUPABASE_URL e SUPABASE_SERVICE_KEY)
#   manifest.txt  data, versioni, estensioni
set -euo pipefail

OUT=${1:?Uso: backup.sh CARTELLA}
: "${SUPABASE_DB_URL:?Manca SUPABASE_DB_URL}"
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
bin() { if [ -n "${PG_BIN:-}" ]; then echo "$PG_BIN/$1"; else echo "$1"; fi; }
PG_DUMP=$(bin pg_dump); PSQL=$(bin psql); PG_RESTORE=$(bin pg_restore)
q() { "$PSQL" "$SUPABASE_DB_URL" -X -q -v ON_ERROR_STOP=1 -At "$@"; }

umask 077
mkdir -p "$OUT"
OUT=$(cd "$OUT" && pwd)

echo "1/5 Tabelle dell'app (public, private)"
"$PG_DUMP" "$SUPABASE_DB_URL" --format=custom --no-owner \
  --schema=public --schema=private --file "$OUT/app.dump"
"$PG_RESTORE" --list "$OUT/app.dump" > /dev/null

echo "2/5 Account (auth.users, auth.identities)"
"$PG_DUMP" "$SUPABASE_DB_URL" --format=custom --data-only \
  --table=auth.users --table=auth.identities --file "$OUT/auth.dump"

echo "3/5 Trigger su auth, storage, realtime, cron"
q -f "$HERE/extras-export.sql" -o "$OUT/extras.sql"

echo "4/5 Conteggio righe"
q -F $'\t' -o "$OUT/counts.tsv" -c "
  select n.nspname || '.' || c.relname,
         (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', n.nspname, c.relname),
                false, true, '')))[1]::text
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where c.relkind in ('r', 'p')
    and (n.nspname in ('public', 'private') or (n.nspname = 'auth' and c.relname in ('users', 'identities')))
  order by 1"

echo "5/5 File dello storage"
q -F $'\t' -o "$OUT/storage-objects.tsv" -c "
  select bucket_id, name, coalesce(metadata ->> 'mimetype', 'application/octet-stream')
  from storage.objects where name is not null order by 1, 2"
NOBJ=$(wc -l < "$OUT/storage-objects.tsv" | tr -d ' ')
STORAGE="non copiati (mancano SUPABASE_URL e SUPABASE_SERVICE_KEY)"
if [ -n "${SUPABASE_URL:-}" ] && [ -n "${SUPABASE_SERVICE_KEY:-}" ]; then
  HDR=(-H "apikey: $SUPABASE_SERVICE_KEY")
  case "$SUPABASE_SERVICE_KEY" in eyJ*) HDR+=(-H "Authorization: Bearer $SUPABASE_SERVICE_KEY");; esac
  n=0
  while IFS=$'\t' read -r bucket name _mime; do
    [ -n "$bucket" ] || continue
    path=$(jq -rn --arg p "$name" '$p | split("/") | map(@uri) | join("/")')
    mkdir -p "$OUT/storage/$bucket/$(dirname "$name")"
    if curl -fsS --retry 3 "${HDR[@]}" -o "$OUT/storage/$bucket/$name" \
      "${SUPABASE_URL%/}/storage/v1/object/authenticated/$(jq -rn --arg b "$bucket" '$b|@uri')/$path" < /dev/null; then
      n=$((n + 1))
    else
      echo "   ATTENZIONE: file non scaricato: $bucket/$name"
      rm -f "$OUT/storage/$bucket/$name"
    fi
  done < "$OUT/storage-objects.tsv"
  STORAGE="$n file su $NOBJ copiati"
fi
echo "   $STORAGE"

{
  echo "Backup NestIN"
  echo "data_utc: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "server: $(q -c 'select version()')"
  echo "pg_dump: $("$PG_DUMP" --version)"
  echo "estensioni: $(q -c "select string_agg(extname || ' ' || extversion, ', ' order by extname) from pg_extension")"
  echo "tabelle: $(wc -l < "$OUT/counts.tsv" | tr -d ' ')"
  echo "account: $(grep -P '^auth\.users\t' "$OUT/counts.tsv" | cut -f2)"
  echo "file_storage: $STORAGE"
} > "$OUT/manifest.txt"
cat "$OUT/manifest.txt"
