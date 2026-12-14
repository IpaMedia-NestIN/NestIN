-- Scrive (come testo SQL) le parti del database che pg_dump degli schemi public/private NON prende,
-- perché vivono negli schemi gestiti da Supabase (auth, storage, cron) o nella pubblicazione realtime.
-- Lo usa scripts/backup/backup.sh: psql -At -f extras-export.sql > extras.sql
-- Il file prodotto si riesegue su un progetto Supabase nuovo dopo il ripristino di app.dump.

select '-- Parti extra di NestIN (trigger su auth/storage, bucket e regole storage, cron, realtime)';
select '\set ON_ERROR_STOP on';
select 'set client_min_messages = warning;';
select 'begin;';

-- 1) Trigger messi da NestIN su tabelle auth/storage (es. on_auth_password_changed su auth.users).
--    Si prendono solo quelli che chiamano funzioni fuori dagli schemi di Supabase.
select format('drop trigger if exists %I on %s;', t.tgname, t.tgrelid::regclass) || E'\n'
       || pg_get_triggerdef(t.oid) || ';'
from pg_trigger t
join pg_class c on c.oid = t.tgrelid
join pg_namespace n on n.oid = c.relnamespace
join pg_proc p on p.oid = t.tgfoid
join pg_namespace pn on pn.oid = p.pronamespace
where not t.tgisinternal
  and n.nspname in ('auth', 'storage')
  and pn.nspname not in ('auth', 'storage', 'extensions', 'realtime', 'pg_catalog')
order by 1;

-- 2) Bucket dello storage (es. avatars). Se il progetto nuovo rifiuta l'inserimento diretto,
--    resta un avviso: il bucket si crea dal pannello Storage con le stesse impostazioni.
select format($f$do $$ begin
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values (%L, %L, %L, %s, %s) on conflict (id) do nothing;
exception when others then
  raise warning 'Bucket %% non creato (%%): crealo dal pannello Storage', %L, sqlerrm;
end $$;$f$,
  b.id, b.name, b.public,
  coalesce(b.file_size_limit::text, 'null'),
  coalesce(quote_literal(b.allowed_mime_types::text) || '::text[]', 'null'),
  b.id)
from storage.buckets b
order by b.id;

-- 3) Regole RLS sulle tabelle dello storage (chi legge/carica le foto profilo).
select format('drop policy if exists %I on %I.%I;', policyname, schemaname, tablename) || E'\n'
       || format('create policy %I on %I.%I as %s for %s to %s%s%s;',
                 policyname, schemaname, tablename, permissive, cmd,
                 (select string_agg(case when r = 'public' then 'public' else quote_ident(r) end, ', ')
                  from unnest(roles) r),
                 coalesce(' using (' || qual || ')', ''),
                 coalesce(' with check (' || with_check || ')', ''))
from pg_policies
where schemaname = 'storage'
order by tablename, policyname;

-- 4) Tabelle dell'app nella pubblicazione realtime (aggiornamenti in diretta).
select format($f$do $$
declare t text;
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    raise warning 'Pubblicazione supabase_realtime assente: realtime non configurato';
    return;
  end if;
  foreach t in array %L::text[] loop
    if not exists (select 1 from pg_publication_tables
                   where pubname = 'supabase_realtime' and format('%%I.%%I', schemaname, tablename) = t) then
      execute format('alter publication supabase_realtime add table %%s', t);
    end if;
  end loop;
end $$;$f$, array_agg(format('%I.%I', schemaname, tablename) order by schemaname, tablename))
from pg_publication_tables
where pubname = 'supabase_realtime' and schemaname in ('public', 'private')
having count(*) > 0;

-- 5) Lavori pg_cron (es. promemoria colloqui). Attenzione: su un progetto nuovo partono davvero.
select format('select cron.unschedule(%L) where exists (select 1 from cron.job where jobname = %L);',
              jobname, jobname) || E'\n'
       || format('select cron.schedule(%L, %L, %L);', jobname, schedule, command)
from cron.job
where jobname is not null
order by jobname;

select 'commit;';
