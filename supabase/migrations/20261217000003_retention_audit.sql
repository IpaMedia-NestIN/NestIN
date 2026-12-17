-- Conservazione dei dati e registro modifiche (thread "Gestire privacy e GDPR", 2026-12-17, punti V8 e V9).
--
-- 1) Tempi di conservazione scelti dall'Amministratore in Impostazioni (school_prefs.retention_*),
--    applicati ogni notte alle 03:15 UTC da private.purge_old_data():
--    - notifiche (campanelle NestIN e NestApp): giorni (predefinito 90)
--    - colloqui passati e registro prenotazioni forzate: mesi (predefinito 12)
--    - presenze, diario, assenze, pasti: mesi (predefinito 24 ≈ fino alla fine dell'anno scolastico successivo)
--    - registro modifiche: mesi (predefinito 12)
--    - tentativi del codice famiglia: 1 giorno (fisso)
--    Fatture, intestatari e anagrafiche non si toccano: si cancellano dalla scheda bambino (admin_erase_kid).
--    I tempi sono proposte da confermare con il consulente privacy.
--
-- 2) Registro modifiche (audit_log): chi ha inserito, cambiato o cancellato dati di bambini, intestatari,
--    famiglie, fatture, avvisi di pagamento, personale, classi e maestre. Si salvano solo QUALI campi sono
--    cambiati, non i valori (minimizzazione). Lo legge solo l'Amministratore.
--
-- Si può rieseguire senza danni.

alter table public.school_prefs add column if not exists retention_notifications_days integer not null default 90
  check (retention_notifications_days between 7 and 3650);
alter table public.school_prefs add column if not exists retention_meetings_months integer not null default 12
  check (retention_meetings_months between 1 and 120);
alter table public.school_prefs add column if not exists retention_daily_months integer not null default 24
  check (retention_daily_months between 1 and 120);
alter table public.school_prefs add column if not exists retention_audit_months integer not null default 12
  check (retention_audit_months between 1 and 120);

-- Registro modifiche ---------------------------------------------------------------------------
create table if not exists public.audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  user_id uuid,
  user_name text,
  table_name text not null,
  op text not null check (op in ('INSERT', 'UPDATE', 'DELETE')),
  row_key text,
  kid_id integer,
  fields text[]
);
create index if not exists audit_log_at_idx on public.audit_log (at desc);
create index if not exists audit_log_kid_idx on public.audit_log (kid_id);
alter table public.audit_log enable row level security;
drop policy if exists "audit_log: amministratore legge" on public.audit_log;
create policy "audit_log: amministratore legge" on public.audit_log
  for select to authenticated using ((select private.is_admin()));
revoke all on public.audit_log from anon, authenticated;
grant select on public.audit_log to authenticated;

create or replace function private.audit_row() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  o jsonb := case when tg_op = 'INSERT' then null else to_jsonb(old) end;
  n jsonb := case when tg_op = 'DELETE' then null else to_jsonb(new) end;
  r jsonb := coalesce(n, o);
  f text[];
  uid uuid := auth.uid();
  who text;
begin
  if tg_op = 'UPDATE' then
    select array_agg(k order by k) into f from (
      select key as k from jsonb_each(n) where key not in ('updated_at') and (o -> key) is distinct from value
      union
      -- dentro kids.info: quali voci (nota, contatto, email…)
      select 'info.' || key from jsonb_each(coalesce(n -> 'info', '{}'::jsonb))
        where tg_table_name = 'kids' and (o -> 'info' -> key) is distinct from value
      union
      select 'info.' || key from jsonb_each(coalesce(o -> 'info', '{}'::jsonb))
        where tg_table_name = 'kids' and not (coalesce(n -> 'info', '{}'::jsonb) ? key)
    ) x;
    if f is null then return null; end if; -- nessun cambiamento vero
  end if;
  if uid is not null then
    select coalesce(nullif(s.name, ''), s.username, s.email) into who from public.staff s where s.user_id = uid;
    if who is null and exists (select 1 from public.families where user_id = uid) then who := 'Famiglia'; end if;
  end if;
  insert into public.audit_log (user_id, user_name, table_name, op, row_key, kid_id, fields)
  values (uid, coalesce(who, case when uid is null then 'Sistema' else 'Account' end), tg_table_name, tg_op,
    coalesce(r ->> 'id', r ->> 'kid_id', r ->> 'user_id'),
    case when tg_table_name = 'kids' then (r ->> 'id')::integer else (r ->> 'kid_id')::integer end,
    f);
  return null;
end;
$$;
revoke execute on function private.audit_row() from public, anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array['kids', 'kid_payers', 'families', 'invoices', 'payment_notices', 'staff', 'class_kids', 'teacher_links', 'enrollments'] loop
    execute format('drop trigger if exists audit_row on public.%I', t);
    execute format('create trigger audit_row after insert or update or delete on public.%I for each row execute function private.audit_row()', t);
  end loop;
end $$;

-- Pulizia notturna -------------------------------------------------------------------------------
create or replace function private.purge_old_data() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  nd integer := coalesce((select retention_notifications_days from public.school_prefs where id = 1), 90);
  mm integer := coalesce((select retention_meetings_months from public.school_prefs where id = 1), 12);
  dm integer := coalesce((select retention_daily_months from public.school_prefs where id = 1), 24);
  am integer := coalesce((select retention_audit_months from public.school_prefs where id = 1), 12);
  res jsonb := '{}'::jsonb;
  n integer;
begin
  delete from public.family_notifications where created_at < now() - make_interval(days => nd); get diagnostics n = row_count; res := res || jsonb_build_object('family_notifications', n);
  delete from public.staff_notifications where created_at < now() - make_interval(days => nd); get diagnostics n = row_count; res := res || jsonb_build_object('staff_notifications', n);
  -- prima ciò che punta agli slot vecchi (chiavi esterne senza cascata)
  delete from public.family_notifications where slot_id in (select id from public.meeting_slots where date < (now() - make_interval(months => mm))::date);
  delete from public.staff_notifications where slot_id in (select id from public.meeting_slots where date < (now() - make_interval(months => mm))::date);
  delete from public.meeting_force_log where slot_id in (select id from public.meeting_slots where date < (now() - make_interval(months => mm))::date);
  delete from public.meeting_slots where date < (now() - make_interval(months => mm))::date; get diagnostics n = row_count; res := res || jsonb_build_object('meeting_slots', n);
  delete from public.meeting_force_log where created_at < now() - make_interval(months => mm); get diagnostics n = row_count; res := res || jsonb_build_object('meeting_force_log', n);
  delete from public.attendance where day < (now() - make_interval(months => dm))::date; get diagnostics n = row_count; res := res || jsonb_build_object('attendance', n);
  delete from public.diary_entries where day < (now() - make_interval(months => dm))::date; get diagnostics n = row_count; res := res || jsonb_build_object('diary_entries', n);
  delete from public.diary_flags where day < (now() - make_interval(months => dm))::date; get diagnostics n = row_count; res := res || jsonb_build_object('diary_flags', n);
  delete from public.meal_absences where day < (now() - make_interval(months => dm))::date; get diagnostics n = row_count; res := res || jsonb_build_object('meal_absences', n);
  delete from public.family_absences where created_at < now() - make_interval(months => dm); get diagnostics n = row_count; res := res || jsonb_build_object('family_absences', n);
  delete from public.audit_log where at < now() - make_interval(months => am); get diagnostics n = row_count; res := res || jsonb_build_object('audit_log', n);
  delete from public.code_attempts where at < now() - interval '1 day'; get diagnostics n = row_count; res := res || jsonb_build_object('code_attempts', n);
  return res;
end;
$$;
revoke execute on function private.purge_old_data() from public, anon, authenticated;

do $$ begin
  if exists (select 1 from cron.job where jobname = 'nestin-pulizia-dati') then
    perform cron.unschedule('nestin-pulizia-dati');
  end if;
  perform cron.schedule('nestin-pulizia-dati', '15 3 * * *', 'select private.purge_old_data()');
end $$;
