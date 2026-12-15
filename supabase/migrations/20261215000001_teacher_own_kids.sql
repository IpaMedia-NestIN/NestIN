-- «Le maestre vedono solo i propri bambini» (richiesta di Loris, 2026-12-15).
-- school_prefs.teacher_own_kids: true (predefinito) = ogni Insegnante legge e scrive solo i bambini
-- a lei assegnati (per classe o per bambino, secondo school_prefs.teacher_assign), in tutte le tabelle
-- con dati dei bambini. false = come prima: il personale legge tutti i bambini.
-- Lo cambia l'Amministratore in Impostazioni. Vale per il database (RLS), non solo per l'app.
--
-- Vedono sempre tutti: Amministratori e Insegnanti con Fatturazione, Classi o "Inserire e modificare
-- bambini" in Permessi (servono tutti i bambini per fatturare, comporre le classi o fare segreteria). Le famiglie non cambiano:
-- per loro restano le regole "i propri figli".
--
-- Le regole nuove sono RESTRITTIVE: si sommano (in AND) a quelle esistenti, che restano invariate.
-- Si può rieseguire senza danni.

alter table public.school_prefs add column if not exists teacher_own_kids boolean not null default true;
update public.school_prefs set teacher_own_kids = true where id = 1;

-- Valore per l'app (anche per chi non legge school_prefs).
create or replace function public.teacher_own_kids() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select teacher_own_kids from public.school_prefs where id = 1), true);
$$;
revoke execute on function public.teacher_own_kids() from public, anon;
grant execute on function public.teacher_own_kids() to authenticated;

-- true = chi chiama vede tutti i bambini (le famiglie restano limitate dalle loro regole).
create or replace function private.sees_all_kids() returns boolean
language sql stable security definer set search_path = '' as $$
  select not private.is_staff()
    or private.is_admin()
    or not public.teacher_own_kids()
    or private.can_any(array['fatturazione', 'classi'])
    or private.can_edit_kids();
$$;
revoke execute on function private.sees_all_kids() from public, anon;
grant execute on function private.sees_all_kids() to authenticated; -- serve alle regole RLS (schema private non esposto)

-- Bambini della maestra collegata, con la stessa regola dell'app (kidsOfTeacher):
-- associazione per classe = bambini delle sue classi, per bambino = i bambini scelti.
create or replace function private.my_teacher_kid_ids() returns setof integer
language sql stable security definer set search_path = '' as $$
  select ck.kid_id
    from public.teacher_links tl
    join public.class_kids ck on ck.class_id = tl.class_id
   where tl.teacher_id = (select auth.uid())
     and coalesce((select p.teacher_assign from public.school_prefs p where p.id = 1), 'class') = 'class'
  union
  select tl.kid_id
    from public.teacher_links tl
   where tl.teacher_id = (select auth.uid()) and tl.kid_id is not null
     and coalesce((select p.teacher_assign from public.school_prefs p where p.id = 1), 'class') = 'kid';
$$;
revoke execute on function private.my_teacher_kid_ids() from public, anon;
grant execute on function private.my_teacher_kid_ids() to authenticated;

-- Regole restrittive per tabella (lettura e scrittura). "(select …) or kid_id in (select …)":
-- Postgres calcola le funzioni una volta per query, non per riga.
do $$
declare
  t record;
begin
  for t in select * from (values
    ('kids', 'id'),
    ('class_kids', 'kid_id'),
    ('diary_entries', 'kid_id'),
    ('diary_flags', 'kid_id'),
    ('family_absences', 'kid_id'),
    ('meal_absences', 'kid_id'),
    ('fee_status', 'kid_id'),
    ('payment_notices', 'kid_id'),
    ('enrollments', 'kid_id')
  ) as v(tbl, col)
  loop
    if to_regclass('public.' || t.tbl) is null then continue; end if;
    execute format('drop policy if exists %I on public.%I', t.tbl || ': maestra solo i propri bambini', t.tbl);
    execute format(
      'create policy %I on public.%I as restrictive for all to authenticated
         using ((select private.sees_all_kids()) or %I in (select private.my_teacher_kid_ids()))
         with check ((select private.sees_all_kids()) or %I in (select private.my_teacher_kid_ids()))',
      t.tbl || ': maestra solo i propri bambini', t.tbl, t.col, t.col);
  end loop;
end $$;

-- Colloqui: la maestra vede i propri slot, quelli prenotati per i suoi bambini e i vecchi slot
-- liberi senza maestra. Le modifiche passano già dalle funzioni (solo slot e bambini suoi).
drop policy if exists "meeting_slots: maestra solo i propri bambini" on public.meeting_slots;
create policy "meeting_slots: maestra solo i propri bambini" on public.meeting_slots
  as restrictive for select to authenticated
  using (
    (select private.sees_all_kids())
    or teacher_id = (select auth.uid())
    or booking_kid_id in (select private.my_teacher_kid_ids())
    or (teacher_id is null and booking_kid_id is null)
  );

-- Presenze: c'era già "maestra solo i suoi bambini" (sempre attiva). Ora segue l'impostazione:
-- con "no" la maestra vede e segna le presenze di tutti, come per le altre pagine; con "sì" i bambini
-- sono gli stessi delle altre pagine (associazione per classe o per bambino, come in Impostazioni).
create or replace function private.attendance_in_scope(p_kid integer, p_class integer)
returns boolean
language sql
stable
security definer
set search_path to ''
as $$
  select private.sees_all_kids()
    or p_kid in (select private.my_teacher_kid_ids())
    or exists (
      select 1 from public.teacher_links tl
      where tl.teacher_id = (select auth.uid()) and tl.class_id = p_class
    );
$$;

-- Corsi visti dalla maestra (senza prezzi): solo le iscrizioni dei suoi bambini.
create or replace function public.staff_enrollments()
returns table(kid_id integer, course_id integer)
language sql stable security definer set search_path = '' as $$
  select e.kid_id, e.course_id
  from public.enrollments e
  where private.is_staff() and private.can_any(array['bambini', 'panoramica', 'corsi', 'fatturazione'])
    and (private.sees_all_kids() or e.kid_id in (select private.my_teacher_kid_ids()));
$$;

-- Aggiornamenti in diretta: l'app della maestra rilegge i bambini quando cambia l'impostazione.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'school_prefs') then
    alter publication supabase_realtime add table public.school_prefs;
  end if;
end $$;
