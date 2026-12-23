-- Migration facultative, après chat.sql et tracker-pilots.sql.
-- N'ajoute aucun événement, aucune inscription. Direction uniquement pour publier.
begin;
create table if not exists public.tracker_collective_events (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 2 and 80 and title=btrim(title)),
  departure text not null check(departure ~ '^[A-Z]{4}$'),
  arrival text not null check(arrival ~ '^[A-Z]{4}$' and arrival <> departure),
  starts_at timestamptz not null,
  ends_at timestamptz not null check(ends_at>starts_at and ends_at<=starts_at+interval '24 hours'),
  created_at timestamptz not null default now()
);
create unique index if not exists tracker_collective_event_unique on public.tracker_collective_events(lower(title),departure,arrival,starts_at,ends_at);
create table if not exists public.tracker_collective_registrations (
  event_id uuid not null references public.tracker_collective_events(id) on delete cascade,
  pilot_id uuid not null references public.pilots(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key(event_id,pilot_id)
);
alter table public.tracker_collective_events enable row level security;
alter table public.tracker_collective_registrations enable row level security;
revoke all on public.tracker_collective_events,public.tracker_collective_registrations from public,anon,authenticated;

create or replace function public.tracker_event_access(p_owner uuid)
returns boolean language plpgsql stable security definer set search_path='' as $$
declare admin_flag boolean;
begin
  if p_owner is null or auth.uid() is distinct from p_owner then raise exception 'Compte pilote différent' using errcode='42501'; end if;
  select p.is_admin into admin_flag from public.pilots p left join public.tracker_pilots t on t.pilot_id=p.id
  where p.id=p_owner and not p.banned and (p.is_admin or t.state='active');
  if not found then raise exception 'Accès pilote actif requis' using errcode='42501'; end if;
  return admin_flag;
end $$;

create or replace function public.tracker_event_list(p_owner uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare admin_flag boolean; result jsonb;
begin
  admin_flag:=public.tracker_event_access(p_owner);
  select coalesce(jsonb_agg(row_data order by starts_at,id),'[]'::jsonb) into result from (
    select e.id,e.starts_at,jsonb_build_object('id',e.id,'title',e.title,'departure',e.departure,'arrival',e.arrival,'startsAt',e.starts_at,'endsAt',e.ends_at,
      'joinable',e.starts_at>now(),
      'joined',exists(select 1 from public.tracker_collective_registrations r where r.event_id=e.id and r.pilot_id=p_owner),
      'count',(select count(*) from public.tracker_collective_registrations r join public.pilots p on p.id=r.pilot_id left join public.tracker_pilots t on t.pilot_id=p.id where r.event_id=e.id and not p.banned and (p.is_admin or t.state='active'))) row_data
    from public.tracker_collective_events e where e.ends_at>now() order by e.starts_at,e.id limit 100
  ) entries;
  return jsonb_build_object('admin',admin_flag,'events',result);
end $$;

create or replace function public.tracker_event_set(p_owner uuid,p_event uuid,p_join boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare event_start timestamptz;
begin
  perform public.tracker_event_access(p_owner);
  if p_event is null or p_join is null then raise exception 'Événement ou action invalide' using errcode='22023'; end if;
  select e.starts_at into event_start from public.tracker_collective_events e where e.id=p_event for update;
  if not found or event_start<=clock_timestamp() then raise exception 'Inscriptions closes ou événement indisponible' using errcode='22023'; end if;
  if p_join then
    insert into public.tracker_collective_registrations(event_id,pilot_id) values(p_event,p_owner) on conflict(event_id,pilot_id) do nothing;
  else
    delete from public.tracker_collective_registrations r where r.event_id=p_event and r.pilot_id=p_owner;
  end if;
  return public.tracker_event_list(p_owner);
end $$;

create or replace function public.tracker_event_publish(p_owner uuid,p_title text,p_departure text,p_arrival text,p_start timestamptz,p_end timestamptz)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if not public.tracker_event_access(p_owner) then raise exception 'Réservé à la Direction' using errcode='42501'; end if;
  if p_title is null or char_length(btrim(p_title)) not between 2 and 80 or p_title ~ '[[:cntrl:]]'
    or p_departure is null or p_departure !~ '^[A-Z]{4}$' or p_arrival is null or p_arrival !~ '^[A-Z]{4}$' or p_departure=p_arrival
    or p_start is null or p_end is null or not isfinite(p_start) or not isfinite(p_end)
    or p_start<=clock_timestamp() or p_start>clock_timestamp()+interval '180 days' or p_end<p_start+interval '15 minutes' or p_end>p_start+interval '24 hours'
  then raise exception 'Titre, aéroports ou horaires invalides' using errcode='22023'; end if;
  insert into public.tracker_collective_events(title,departure,arrival,starts_at,ends_at) values(btrim(p_title),p_departure,p_arrival,p_start,p_end)
    on conflict do nothing;
  return public.tracker_event_list(p_owner);
end $$;
revoke all on function public.tracker_event_access(uuid),public.tracker_event_list(uuid),public.tracker_event_set(uuid,uuid,boolean),public.tracker_event_publish(uuid,text,text,text,timestamptz,timestamptz) from public,anon,authenticated;
grant execute on function public.tracker_event_list(uuid),public.tracker_event_set(uuid,uuid,boolean),public.tracker_event_publish(uuid,text,text,text,timestamptz,timestamptz) to authenticated;
commit;
