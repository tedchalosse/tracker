begin;
do $guard$
declare tab record; fp jsonb; fingerprints jsonb:='{}'; functions jsonb;
begin
 for tab in select c.oid,format('%I.%I',n.nspname,c.relname) as fqname
 from pg_class c join pg_namespace n on n.oid=c.relnamespace
 where n.nspname='public' and c.relkind in('r','p') and c.relname in ('pilots','tracker_pilots','aircraft_state','aircraft_log','aircraft_bookings','company_flights','lat_assign_availability','lat_assign_qualifications','lat_assignments','lat_auto_settings','lat_auto_route_rules','lat_auto_days','lat_auto_occurrences','lat_crew_rosters','lat_late_dispatches','lat_parked_confirmations','lat_catalogue_archive_20261224','lat_catalogue_provenance_20261224','lat_assignment_declines','lat_programme_cancellations') order by c.oid
 loop
  execute 'lock table '||tab.fqname||' in share mode nowait';
  execute format('select jsonb_build_array(count(*),md5(coalesce(string_agg(md5(to_jsonb(x)::text),'''' order by md5(to_jsonb(x)::text)),''''))) from %s x',tab.fqname) into fp;
  fingerprints:=fingerprints||jsonb_build_object(tab.fqname,fp);
 end loop;
 select coalesce(jsonb_object_agg(p.oid::regprocedure::text,jsonb_build_array(md5(pg_get_functiondef(p.oid)),p.proowner,p.proacl)),'{}')
 into functions from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where n.nspname='public' and p.prokind='f' and p.proname like 'lat\_%' escape '\' and p.proname not like 'lat\_flex\_%' escape '\';
 if (select count(*) from jsonb_object_keys(fingerprints))<>20 then raise exception 'LAT_SERVICE_TABLES_OPERATIONNELLES_MANQUANTES';end if;
 perform set_config('lat.flex38_data_guard',fingerprints::text,true);
 perform set_config('lat.flex38_function_guard',functions::text,true);
end $guard$;
-- Disponibilité 24 h = choix des jours de départ possibles, PAS 24 heures
-- de travail, PAS une réservation. Les créneaux techniques restent bornés.
create table if not exists public.lat_flex_days(
 pilot_id uuid not null references public.pilots(id) on delete cascade,
 day date not null, base text not null check(base~'^[A-Z0-9]{4}$'),
 active boolean not null default true, replace_manual boolean not null default false,
 window_id bigint references public.lat_assign_availability(id) on delete set null,
 declared_at timestamptz not null default now(), primary key(pilot_id,day)
);
alter table public.lat_flex_days enable row level security;
revoke all on public.lat_flex_days from public,anon,authenticated;

-- Conservative LAT simulator rest policy: >=12 h, >=14 h for long duty,
-- and never less than the preceding actual duty. After six consecutive
-- duty days use a 36-hour simulator recovery interval. Not an EASA FTL engine.
create or replace function public.lat_flex_rest_for(p_pilot uuid,p_day date) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare last_day date; a record; release_at timestamptz; first_at timestamptz;
 last_log timestamptz; last_location text; actual_at timestamptz; block numeric:=0; rest interval:=interval '12 hours'; recent_free timestamptz; n int; uncertain boolean:=false;
begin
 select max(x.departure_date) into last_day from public.lat_assignments x
 where x.pilot_id=p_pilot and x.state='planned' and x.departure_date<p_day and x.arr_at>=((p_day-2)::timestamp at time zone 'UTC');
 if last_day is not null then
  for a in select x.*,public.lat_late_service_log(x) log_id from public.lat_assignments x
   where x.pilot_id=p_pilot and x.state='planned' and x.departure_date=last_day order by x.dep_at loop
   if a.log_id is null then uncertain:=true;continue;end if;
   select l.at into actual_at from public.aircraft_log l where l.id=a.log_id;
   if actual_at is null then uncertain:=true;continue;end if;
   first_at:=least(coalesce(first_at,a.occupied_from),a.occupied_from);
   release_at:=greatest(coalesce(release_at,actual_at),actual_at+interval '30 minutes',a.occupied_until);
   block:=block+extract(epoch from(a.arr_at-a.dep_at))/60;
   if last_log is null or actual_at>=last_log then last_log:=actual_at;last_location:=a.arrival;end if;
  end loop;
  if uncertain then return jsonb_build_object('status','review','reason','ARRIVEE_NON_CONFIRMEE');end if;
  if release_at is not null then
   rest:=greatest(interval '12 hours',release_at-first_at,case when block>480 then interval '14 hours' else interval '12 hours' end);
   select count(distinct x.departure_date) into n from public.lat_assignments x
   where x.pilot_id=p_pilot and x.state='planned' and x.departure_date between last_day-5 and last_day and public.lat_late_service_log(x) is not null;
   if n>=6 then rest:=greatest(rest,interval '36 hours');end if;
  end if;
 end if;
 -- Include a more recent observed company flight outside the assigned duty.
 select max(l.at) into recent_free from public.aircraft_log l where l.user_id=p_pilot and l.kind='vol'
 and l.at<=now()+interval '15 seconds' and l.at>=((p_day-2)::timestamp at time zone 'UTC')
 and not exists(select 1 from public.lat_assignments x where x.pilot_id=p_pilot and x.departure_date=p_day and x.state='planned' and public.lat_late_service_log(x)=l.id);
 if recent_free is not null and (last_log is null or recent_free>last_log) then
  release_at:=greatest(coalesce(release_at,recent_free),recent_free+interval '30 minutes');
  rest:=greatest(rest,interval '12 hours');
  select l.arr into last_location from public.aircraft_log l where l.user_id=p_pilot and l.kind='vol' and l.at=recent_free order by l.id desc limit 1;
 end if;
 if release_at is null then return jsonb_build_object('status','ready');end if;
 return jsonb_build_object('status','ready','ready_at',release_at+rest,'released_at',release_at,
  'rest_minutes',ceil(extract(epoch from rest)/60)::int,'airport',last_location);
end $$;

create or replace function public.lat_flex_read() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare me uuid:=auth.uid(); d date:=(now() at time zone 'UTC')::date; days jsonb; today public.lat_flex_days;
begin
 if not public.lat_assign_actor(me) then raise exception 'PILOTE_NON_AUTORISE' using errcode='42501';end if;
 select coalesce(jsonb_agg(jsonb_build_object('day',f.day,'base',f.base,'active',f.active,
   'start',v.starts_at,'end',v.ends_at,'window_active',coalesce(v.active,false)) order by f.day),'[]'::jsonb) into days
 from public.lat_flex_days f left join public.lat_assign_availability v on v.id=f.window_id and v.pilot_id=me
 where f.pilot_id=me and f.day between d and d+13;
 select * into today from public.lat_flex_days f where f.pilot_id=me and f.day=d and f.active;
 return jsonb_build_object('day',d,'active',found,'days',days,'rest',public.lat_flex_rest_for(me,d));
end $$;

create or replace function public.lat_flex_calendar(p_days date[],p_base text,p_active boolean,p_replace boolean default false) returns jsonb
language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); d date:=(now() at time zone 'UTC')::date; x date; f public.lat_flex_days;
begin
 if not public.lat_assign_actor(me) then raise exception 'PILOTE_NON_AUTORISE' using errcode='42501';end if;
 if p_days is null or cardinality(p_days) not between 1 and 14 or p_active is null or p_replace is null
 or p_base is null or p_base!~'^[A-Z0-9]{4}$' or exists(select 1 from unnest(p_days) q where q is null or q<d or q>d+13)
 or (select count(distinct q) from unnest(p_days) q)<>cardinality(p_days) then raise exception 'JOURS_INVALIDES' using errcode='22023';end if;
 lock table public.lat_assign_availability,public.lat_assignments,public.lat_flex_days in share row exclusive mode nowait;
 foreach x in array p_days loop
  insert into public.lat_flex_days(pilot_id,day,base,active,replace_manual) values(me,x,p_base,p_active,p_replace)
   on conflict(pilot_id,day) do update set base=excluded.base,active=excluded.active,replace_manual=excluded.replace_manual,declared_at=now() returning * into f;
  -- Disabling a day never withdraws an existing planned assignment/booking.
  if not p_active and f.window_id is not null then
   update public.lat_assign_availability v set active=false where v.id=f.window_id and v.pilot_id=me and v.active
    and not exists(select 1 from public.lat_assignments a where a.availability_id=v.id and a.state='planned')
    and not exists(select 1 from public.aircraft_bookings b where b.user_id=me and b.until>now());
  end if;
 end loop;
 return public.lat_flex_read();
end $$;

-- Guard even Direction/old-client writes for pilots who opted into 24 h.
-- Existing rows are not rewritten; actual prior duty proof is mandatory.
create or replace function public.lat_flex_assignment_guard() returns trigger
language plpgsql security definer set search_path='' as $$
declare r jsonb;
begin
 if new.state<>'planned' then return new;end if;
 if tg_op='UPDATE' and old.state='planned' and old.pilot_id=new.pilot_id and old.dep_at=new.dep_at and old.arr_at=new.arr_at and old.occupied_from=new.occupied_from and old.occupied_until=new.occupied_until then return new;end if;
 if not exists(select 1 from public.lat_flex_days f where f.pilot_id=new.pilot_id and f.day=new.departure_date and f.active) then return new;end if;
 r:=public.lat_flex_rest_for(new.pilot_id,new.departure_date);
 if r->>'status'<>'ready' or (r->>'ready_at' is not null and new.occupied_from<(r->>'ready_at')::timestamptz) then
  raise exception 'LAT_REPOS_PILOTE_INSUFFISANT' using errcode='23514';end if;
 return new;
end $$;
drop trigger if exists lat_flex_assignment_guard on public.lat_assignments;
create trigger lat_flex_assignment_guard before insert or update on public.lat_assignments for each row execute function public.lat_flex_assignment_guard();

-- Materialise just one bounded availability after checking the real duty and
-- finding a compatible rotation with the existing Test.37 engine. A failed
-- candidate runs in a subtransaction: no archived slot or row survives.
create or replace function public.lat_flex_prepare_today() returns jsonb
language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); d date:=(now() at time zone 'UTC')::date; f public.lat_flex_days; r jsonb; quote jsonb; origin text;
 first_at timestamptz; trial timestamptz; start_at timestamptz; end_at timestamptz; id_new bigint; current_id bigint; accepted boolean;
begin
 if not public.lat_assign_actor(me) then raise exception 'PILOTE_NON_AUTORISE' using errcode='42501';end if;
 if current_setting('transaction_isolation')<>'read committed' then raise exception 'ISOLATION_NON_SUPPORTEE' using errcode='40001';end if;
 lock table public.company_flights,public.pilots,public.tracker_pilots,public.aircraft_state,public.aircraft_log,public.aircraft_bookings,public.lat_assign_availability,public.lat_assign_qualifications,public.lat_assignments,public.lat_auto_settings,public.lat_auto_route_rules,public.lat_auto_days,public.lat_auto_occurrences,public.lat_assignment_declines,public.lat_programme_cancellations,public.lat_flex_days in share row exclusive mode nowait;
 select * into f from public.lat_flex_days x where x.pilot_id=me and x.day=d and x.active for update;
 if not found then return jsonb_build_object('day',d,'status','inactive');end if;
 if not exists(select 1 from public.lat_auto_settings where singleton and enabled and auto_assign_enabled) or not exists(select 1 from public.lat_auto_days where departure_date=d) then
  return jsonb_build_object('day',d,'status','not-generated');end if;
 r:=public.lat_flex_rest_for(me,d);
 if r->>'status'<>'ready' then return jsonb_build_object('day',d,'status','review','rest',r);end if;
 if exists(select 1 from public.lat_assignments a where a.pilot_id=me and a.state='planned' and a.departure_date=d) then
  return jsonb_build_object('day',d,'status','existing','rest',r);end if;
 if exists(select 1 from public.aircraft_bookings b where b.user_id=me and b.kind='vol' and b.until>now()) then
  return jsonb_build_object('day',d,'status','busy','rest',r);end if;
 first_at:=greatest(date_trunc('minute',now()+interval '2 minutes')+interval '1 minute',coalesce((r->>'ready_at')::timestamptz,'-infinity'));
 if (first_at at time zone 'UTC')::date<>d or first_at+interval '45 minutes'>=(d+1)::timestamp at time zone 'UTC' then
  return jsonb_build_object('day',d,'status','rest','rest',r);end if;
 origin:=case when r->>'airport' ~ '^[A-Z0-9]{4}$' then r->>'airport' else f.base end;
 -- A previously generated window remains idempotent while it is compatible.
 select v.id into current_id from public.lat_assign_availability v where v.id=f.window_id and v.pilot_id=me and v.active and v.ends_at>now() and v.departure=origin
 and v.starts_at>=coalesce((r->>'ready_at')::timestamptz,'-infinity');
 if found then
  quote:=public.lat_service_rotation_today();
  if quote->>'status'='ready' and (quote->'candidate'->>'availability_id')::bigint=current_id then
   return jsonb_build_object('day',d,'status','ready','rest',r,'window_id',current_id,'origin',origin);end if;
 end if;
 -- Existing scheduled official flight first, then immediate or night service
 -- on approved catalogue. Try a bounded set of presentation times.
 for trial in
  select z.t from (
   select distinct o.occupied_from t,0 priority from public.lat_auto_occurrences o join public.aircraft_state s on s.reg=o.reg and s.location=o.departure
    join public.lat_assign_qualifications q on q.pilot_id=me and q.active and q.aircraft_type=o.aircraft_type
    where o.departure_date=d and o.departure=origin and o.occupied_from>=first_at and public.lat_auto_source_valid(o)
   union all select first_at,1
   union all select greatest(first_at,(d+time '18:00') at time zone 'UTC'),2
  ) z order by z.priority,z.t limit 12
 loop
  start_at:=greatest(first_at,trial);
  if (start_at at time zone 'UTC')::date<>d or start_at+interval '45 minutes'>=(d+1)::timestamp at time zone 'UTC' then continue;end if;
  end_at:=least(start_at+interval '16 hours',now()+interval '14 days');
  accepted:=false;
  begin
   -- Explicit replacement of unassigned same-day windows only. Preserve any
   -- previous-day/night slot or linked assignment. No historical deletion.
   update public.lat_assign_availability v set active=false where v.pilot_id=me and v.active
    and (v.id=f.window_id or (f.replace_manual and (v.starts_at at time zone 'UTC')::date=d))
    and not exists(select 1 from public.lat_assignments a where a.availability_id=v.id and a.state='planned');
   -- Bound the new service before any protected next-day/manual window.
   select least(end_at,coalesce(min(v.starts_at),end_at)) into end_at from public.lat_assign_availability v
    where v.pilot_id=me and v.active and v.starts_at>=start_at and v.starts_at<end_at;
   if end_at<=start_at+interval '1 hour' or exists(select 1 from public.lat_assign_availability v where v.pilot_id=me and v.active and v.starts_at<end_at and v.ends_at>start_at) then raise no_data_found;end if;
   insert into public.lat_assign_availability(pilot_id,departure,starts_at,ends_at,active) values(me,origin,start_at,end_at,true) returning id into id_new;
   quote:=public.lat_service_rotation_today();
   if quote->>'status'<>'ready' or coalesce((quote->'candidate'->>'availability_id')::bigint,0)<>id_new then raise no_data_found;end if;
   update public.lat_flex_days x set window_id=id_new where x.pilot_id=me and x.day=d and x.active;
   accepted:=true;
  exception when no_data_found then accepted:=false;
  end;
  if accepted then return jsonb_build_object('day',d,'status','ready','rest',r,'window_id',id_new,'origin',origin,'start',start_at,'end',end_at);end if;
 end loop;
 -- No candidate or protected overlap; user slots remain exactly unchanged.
 return jsonb_build_object('day',d,'status',case when (r->>'ready_at')::timestamptz>now() then 'rest' else 'empty' end,'rest',r);
end $$;
revoke all on function public.lat_flex_rest_for(uuid,date),public.lat_flex_assignment_guard(),public.lat_flex_read(),public.lat_flex_calendar(date[],text,boolean,boolean),public.lat_flex_prepare_today() from public,anon,authenticated;
grant execute on function public.lat_flex_read(),public.lat_flex_calendar(date[],text,boolean,boolean),public.lat_flex_prepare_today() to authenticated;
do $guard$
declare tab record; fp jsonb; fingerprints jsonb:='{}'; functions jsonb; rpc oid:=to_regprocedure('public.lat_flex_read()');
begin
 for tab in select c.oid,format('%I.%I',n.nspname,c.relname) as fqname
 from pg_class c join pg_namespace n on n.oid=c.relnamespace
 where n.nspname='public' and c.relkind in('r','p') and c.relname in ('pilots','tracker_pilots','aircraft_state','aircraft_log','aircraft_bookings','company_flights','lat_assign_availability','lat_assign_qualifications','lat_assignments','lat_auto_settings','lat_auto_route_rules','lat_auto_days','lat_auto_occurrences','lat_crew_rosters','lat_late_dispatches','lat_parked_confirmations','lat_catalogue_archive_20261224','lat_catalogue_provenance_20261224','lat_assignment_declines','lat_programme_cancellations') order by c.oid
 loop
  execute format('select jsonb_build_array(count(*),md5(coalesce(string_agg(md5(to_jsonb(x)::text),'''' order by md5(to_jsonb(x)::text)),''''))) from %s x',tab.fqname) into fp;
  fingerprints:=fingerprints||jsonb_build_object(tab.fqname,fp);
 end loop;
 if fingerprints is distinct from current_setting('lat.flex38_data_guard')::jsonb then raise exception 'LAT_SERVICE_DONNEES_MODIFIEES';end if;
 select coalesce(jsonb_object_agg(p.oid::regprocedure::text,jsonb_build_array(md5(pg_get_functiondef(p.oid)),p.proowner,p.proacl)),'{}')
 into functions from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where n.nspname='public' and p.prokind='f' and p.proname like 'lat\_%' escape '\' and p.proname not like 'lat\_flex\_%' escape '\';
 if functions is distinct from current_setting('lat.flex38_function_guard')::jsonb then raise exception 'LAT_SERVICE_FONCTIONS_EXISTANTES_MODIFIEES';end if;
 if has_table_privilege('authenticated','public.lat_flex_days','SELECT') or has_function_privilege('authenticated','public.lat_flex_rest_for(uuid,date)','EXECUTE') or has_function_privilege('anon','public.lat_flex_calendar(date[],text,boolean,boolean)','EXECUTE') or has_function_privilege('anon','public.lat_flex_prepare_today()','EXECUTE') or not has_function_privilege('authenticated','public.lat_flex_prepare_today()','EXECUTE') then raise exception 'LAT_FLEX_PRIVILEGES';end if;
 if rpc is null or not exists(select 1 from pg_proc p where p.oid=rpc and p.provolatile='s' and p.prosecdef and p.prokind='f' and p.proconfig @> array['search_path=""'])
  or not has_function_privilege('authenticated',rpc,'EXECUTE')
  or has_function_privilege('anon',rpc,'EXECUTE')
  or exists(select 1 from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where p.oid=rpc and a.grantee=0 and a.privilege_type='EXECUTE')
 then raise exception 'LAT_SERVICE_PRIVILEGES_OU_LECTURE_SEULE_INVALIDES';end if;
end $guard$;
notify pgrst,'reload schema';
commit;
select 'LAT_DISPONIBILITE_24H_INSTALLEE_DONNEES_INCHANGEES' resultat,20 tables_controlees;
