-- Privacy e GDPR (thread "Gestire privacy e GDPR", 2026-12-17).
--
-- 1) Rette: con la sezione Rette visibile in NestApp la policy "fee_status: la famiglia paga" permetteva
--    a un genitore di segnarsi la retta come pagata da solo. NestApp non la usa più (i pagamenti passano
--    dagli avvisi di pagamento, che segna la scuola): la togliamo.
--
-- 2) Informative privacy (art. 13 GDPR) per famiglie e personale. Il testo lo scrive e lo pubblica
--    l'Amministratore in NestIN (Impostazioni → Privacy): niente dati reali del titolare nel codice.
--    Ogni pubblicazione è una versione nuova; chi entra deve confermare di averla letta (presa visione,
--    non consenso). Il testo pubblicato è leggibile anche senza accesso, dalla schermata di login.
--
-- Si può rieseguire senza danni.

drop policy if exists "fee_status: la famiglia paga" on public.fee_status;

create table if not exists public.privacy_notices (
  audience text not null check (audience in ('famiglie', 'personale')),
  version integer not null check (version > 0),
  body text not null check (length(body) between 50 and 60000),
  published_at timestamptz not null default now(),
  published_by uuid default auth.uid(),
  primary key (audience, version)
);
alter table public.privacy_notices enable row level security;

drop policy if exists "privacy_notices: tutti leggono" on public.privacy_notices;
create policy "privacy_notices: tutti leggono" on public.privacy_notices
  for select to anon, authenticated using (true);
drop policy if exists "privacy_notices: amministratore pubblica" on public.privacy_notices;
create policy "privacy_notices: amministratore pubblica" on public.privacy_notices
  for insert to authenticated with check ((select private.is_admin()));
-- Nessun update/delete: le versioni pubblicate restano come prova di cosa è stato mostrato.
revoke all on public.privacy_notices from anon, authenticated;
grant select on public.privacy_notices to anon, authenticated;
grant insert on public.privacy_notices to authenticated;

create table if not exists public.privacy_acks (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  audience text not null,
  version integer not null,
  acked_at timestamptz not null default now(),
  primary key (user_id, audience, version),
  foreign key (audience, version) references public.privacy_notices (audience, version)
);
alter table public.privacy_acks enable row level security;

drop policy if exists "privacy_acks: la propria" on public.privacy_acks;
create policy "privacy_acks: la propria" on public.privacy_acks
  for select to authenticated using (user_id = (select auth.uid()) or (select private.is_admin()));
drop policy if exists "privacy_acks: conferma la propria" on public.privacy_acks;
create policy "privacy_acks: conferma la propria" on public.privacy_acks
  for insert to authenticated with check (user_id = (select auth.uid()));
revoke all on public.privacy_acks from anon, authenticated;
grant select, insert on public.privacy_acks to authenticated;

-- Quante persone hanno confermato l'ultima versione (solo Amministratore).
create or replace function public.privacy_ack_stats()
returns table (audience text, version integer, published_at timestamptz, acked bigint, total bigint)
language sql stable security definer set search_path = '' as $$
  with last as (
    select distinct on (n.audience) n.audience, n.version, n.published_at
    from public.privacy_notices n order by n.audience, n.version desc
  ), people as (
    select 'personale'::text as audience, s.user_id from public.staff s where s.active and not s.is_superuser
    union
    select 'famiglie', f.user_id from public.families f where f.user_id is not null
  )
  select l.audience, l.version, l.published_at,
    (select count(*) from public.privacy_acks a join people p on p.user_id = a.user_id and p.audience = a.audience
      where a.audience = l.audience and a.version = l.version),
    (select count(*) from people p where p.audience = l.audience)
  from last l
  where private.is_admin();
$$;
revoke execute on function public.privacy_ack_stats() from public, anon;
grant execute on function public.privacy_ack_stats() to authenticated;

-- Avviso Supabase: la funzione che attiva RLS sulle tabelle nuove non va chiamata via API.
do $$ begin
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'rls_auto_enable') then
    revoke execute on function public.rls_auto_enable() from public, anon, authenticated;
  end if;
end $$;
