-- Diritto alla cancellazione (art. 17 GDPR) e fine frequenza: l'Amministratore cancella i dati di un bambino
-- dalla scheda in NestIN (thread "Gestire privacy e GDPR", 2026-12-17).
--
-- Cosa sparisce: il bambino e tutto ciò che è collegato (presenze, diario, assenze, corsi, classi, maestre,
-- rette, avvisi di pagamento, intestatario, piani e voci di fatturazione), il nome dai colloqui prenotati (lo slot
-- torna libero), dalle notifiche e dal registro delle prenotazioni forzate.
-- Se la famiglia non ha altri figli: anche la famiglia, il codice NestApp, le risposte alle comunicazioni,
-- le notifiche, le preferenze, le iscrizioni push e l'account NestApp.
-- Cosa resta: le fatture già emesse (obbligo di conservazione di 10 anni, art. 2220 c.c.), che hanno
-- dentro la copia dei dati di fatturazione.
--
-- Ogni cancellazione lascia una riga in erasure_log senza dati personali (numero del bambino, quando, chi, quante righe).
-- Si può rieseguire senza danni.

create table if not exists public.erasure_log (
  id bigint generated always as identity primary key,
  kid_id integer not null,
  family_erased boolean not null default false,
  invoices_kept integer not null default 0,
  erased_at timestamptz not null default now(),
  erased_by uuid default auth.uid(),
  erased_by_name text
);
alter table public.erasure_log enable row level security;
drop policy if exists "erasure_log: amministratore legge" on public.erasure_log;
create policy "erasure_log: amministratore legge" on public.erasure_log
  for select to authenticated using ((select private.is_admin()));
revoke all on public.erasure_log from anon, authenticated;
grant select on public.erasure_log to authenticated;

create or replace function public.admin_erase_kid(p_kid integer)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_family bigint;
  v_user uuid;
  v_others integer;
  v_invoices integer;
  v_family_erased boolean := false;
begin
  if not private.is_admin() then
    raise exception 'Solo l''Amministratore può cancellare i dati di un bambino.' using errcode = '42501';
  end if;
  select family_id into v_family from public.kids where id = p_kid;
  if not found then
    raise exception 'Bambino non trovato.' using errcode = 'P0002';
  end if;

  select count(*) into v_invoices from public.invoices where kid_id = p_kid;

  -- Colloqui: lo slot prenotato torna libero, il bambino esce dagli slot riservati.
  update public.meeting_slots
     set booking_kid_id = null, booking_status = null, booking_note = null, booked_at = null,
         reminder_sent_at = null, forced_by = null, forced_by_name = null, forced_at = null
   where booking_kid_id = p_kid;
  update public.meeting_slots set kid_ids = array_remove(kid_ids, p_kid) where p_kid = any(kid_ids);
  delete from public.meeting_force_log where kid_id = p_kid;
  delete from public.staff_notifications where kid_id = p_kid;
  delete from public.family_notifications where kid_id = p_kid;

  -- Il bambino (le tabelle collegate si cancellano a cascata).
  delete from public.kids where id = p_kid;

  -- La famiglia, se non ha altri figli.
  if v_family is not null then
    select count(*) into v_others from public.kids where family_id = v_family;
    if v_others = 0 then
      select user_id into v_user from public.families where id = v_family;
      delete from public.families where id = v_family;
      v_family_erased := true;
      if v_user is not null and not exists (select 1 from public.staff where user_id = v_user) then
        delete from public.push_subscriptions where user_id = v_user;
        delete from public.user_prefs where user_id = v_user;
        begin
          delete from auth.users where id = v_user;
        exception when insufficient_privilege then
          null; -- l'account resta senza dati: non vede più nulla
        end;
      end if;
    end if;
  end if;

  insert into public.erasure_log (kid_id, family_erased, invoices_kept, erased_by_name)
  values (p_kid, v_family_erased, v_invoices, (select name from public.staff where user_id = auth.uid()));

  return jsonb_build_object('family_erased', v_family_erased, 'invoices_kept', v_invoices);
end;
$$;
revoke execute on function public.admin_erase_kid(integer) from public, anon;
grant execute on function public.admin_erase_kid(integer) to authenticated;
