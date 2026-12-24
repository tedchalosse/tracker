begin;
-- Activation LAT Test.31 : aucun vol, aucune affectation ni réservation existante modifiée.
-- Exécuter uniquement après vérification sur PostgreSQL isolé.
do $guard$
declare tab record; fp jsonb; fingerprints jsonb:='{}';
begin
 for tab in select c.oid,format('%I.%I',n.nspname,c.relname) fqname
 from pg_class c join pg_namespace n on n.oid=c.relnamespace
 where n.nspname='public' and c.relkind in('r','p') and c.relname in ('pilots','tracker_pilots','aircraft_state','aircraft_log','aircraft_bookings','company_flights','lat_assign_availability','lat_assign_qualifications','lat_assignments','lat_auto_settings','lat_auto_route_rules','lat_auto_days','lat_auto_occurrences','lat_crew_rosters','lat_late_dispatches','lat_parked_confirmations','lat_catalogue_archive_20261224','lat_catalogue_provenance_20261224') order by c.oid
 loop
  execute 'lock table '||tab.fqname||' in share mode nowait';
  execute format('select jsonb_build_array(count(*),md5(coalesce(string_agg(md5(to_jsonb(x)::text),'''' order by md5(to_jsonb(x)::text)),''''))) from %s x',tab.fqname) into fp;
  fingerprints:=fingerprints||jsonb_build_object(tab.fqname,fp);
 end loop;
 if (select count(*) from jsonb_object_keys(fingerprints))<>18 or to_regprocedure('public.lat_late_service_preview(text,timestamptz)') is null then raise exception 'LAT_TEST27_REQUIS';end if;
 perform set_config('lat.cancel_guard',fingerprints::text,true);
end $guard$;
-- Durable pilot refusal for one numbered occurrence; never suppresses another pilot.
create table if not exists public.lat_assignment_declines (
 flight_number text not null check(flight_number ~ '^LAT[0-9]{2,4}[A-Z]?$'),
 departure_date date not null,
 pilot_id uuid not null references public.pilots(id) on delete cascade,
 declined_at timestamptz not null default now(),
 primary key (flight_number,departure_date,pilot_id)
);
alter table public.lat_assignment_declines enable row level security;
revoke all on public.lat_assignment_declines from public,anon,authenticated;
-- A released assignment cannot silently come back when Direction opens Planning.
-- Patch only the audited candidate predicate; abort an unexpected server edition.
do $patch$
declare def text:=pg_get_functiondef('public.lat_assign_preview(date)'::regprocedure);
 needle text:='and not(v.pilot_id=any(used_pilots))';
 addition text:='and not exists(select 1 from public.lat_assignment_declines declined where declined.pilot_id=v.pilot_id and declined.flight_number=f.number and declined.departure_date=p_day)';
begin
 if position(addition in def)=0 then
  if (length(def)-length(replace(def,needle,'')))/length(needle)<>1 then raise exception 'LAT_AFFECTATION_VERSION_INATTENDUE';end if;
  execute replace(def,needle,needle||E'\n        '||addition);
 end if;
end $patch$;
create or replace function public.lat_assignment_declined_guard() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.state='planned' and exists(select 1 from public.lat_assignment_declines d where d.flight_number=new.flight_number and d.departure_date=new.departure_date and d.pilot_id=new.pilot_id) then
  raise exception 'AFFECTATION_RETIREE_PAR_PILOTE' using errcode='23514';
 end if;
 return new;
end $$;
lock table public.lat_assignments in access exclusive mode nowait;
drop trigger if exists lat_assignment_declined_guard on public.lat_assignments;
create trigger lat_assignment_declined_guard before insert or update on public.lat_assignments for each row execute function public.lat_assignment_declined_guard();
revoke all on function public.lat_assignment_declined_guard() from public,anon,authenticated;
create or replace function public.lat_assign_release_own(p_flight text,p_day date,p_reg text,p_dep timestamptz,p_arr timestamptz,p_from text,p_to text,p_type text,p_booking_until timestamptz default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); a public.lat_assignments; b public.aircraft_bookings;
begin
 if not public.lat_assign_actor(me) then raise exception 'PILOTE_NON_AUTORISE' using errcode='42501';end if;
 if p_flight is null or p_flight !~ '^LAT[0-9]{2,4}[A-Z]?$' or p_day is null or p_reg is null or p_reg !~ '^[A-Z0-9-]{3,10}$'
 or p_dep is null or p_arr is null or not isfinite(p_dep) or not isfinite(p_arr) or p_arr<=p_dep or (p_dep at time zone 'UTC')::date<>p_day
 or p_from is null or p_to is null or p_from !~ '^[A-Z0-9]{4}$' or p_to !~ '^[A-Z0-9]{4}$' or p_from=p_to or p_type is null
 or (p_booking_until is not null and not isfinite(p_booking_until)) then raise exception 'AFFECTATION_INVALIDE' using errcode='22023';end if;
 if current_setting('transaction_isolation')<>'read committed' then raise exception 'ISOLATION_NON_SUPPORTEE' using errcode='40001';end if;
 -- Existing reservations and completion writes cannot race this transaction.
 lock table public.aircraft_log,public.aircraft_bookings,public.lat_assignments,public.lat_assignment_declines in share row exclusive mode nowait;
 if not public.lat_assign_actor(me) then raise exception 'PILOTE_NON_AUTORISE' using errcode='42501';end if;
 select * into a from public.lat_assignments x where x.flight_number=p_flight and x.departure_date=p_day and x.pilot_id=me
  and x.reg=p_reg and x.dep_at=p_dep and x.arr_at=p_arr and x.departure=p_from and x.arrival=p_to and x.aircraft_type=p_type;
 if not found then return jsonb_build_object('status','not_confirmed');end if;
 if a.state='released' then return jsonb_build_object('status','already_released');end if;
 if a.dep_at<=now() then return jsonb_build_object('status','past');end if;
 if exists(select 1 from public.aircraft_log l where l.kind='vol' and l.user_id=me and l.reg=a.reg and l.dep=a.departure and l.arr=a.arrival
 and regexp_replace(upper(btrim(l.callsign)),'^LAT0+','LAT')=regexp_replace(a.flight_number,'^LAT0+','LAT') and l.at>=least(a.assigned_at,a.occupied_from)) then
  return jsonb_build_object('status','observed');end if;
 select * into b from public.aircraft_bookings x where x.reg=a.reg and x.until>now();
 if found then
  -- Booking has no occurrence foreign key. Only the exact own booking produced by
  -- Tracker's preparation (arr+2h), confirmed by that caller, may be removed.
  if b.user_id is distinct from me or b.kind is distinct from 'vol' or p_booking_until is null or b.until is distinct from p_booking_until or b.until is distinct from a.arr_at+interval '2 hours' or b.taken_at<a.assigned_at then
   return jsonb_build_object('status','booking_conflict');end if;
  delete from public.aircraft_bookings x where x.reg=a.reg and x.user_id=me and x.kind='vol' and x.until=p_booking_until;
 end if;
 update public.lat_assignments x set state='released',released_at=now() where x.flight_number=a.flight_number and x.departure_date=a.departure_date and x.pilot_id=me and x.state='planned';
 if not found then raise exception 'AFFECTATION_MODIFIEE' using errcode='40001';end if;
 insert into public.lat_assignment_declines(flight_number,departure_date,pilot_id) values(a.flight_number,a.departure_date,me) on conflict do nothing;
 return jsonb_build_object('status','released','booking_released',b.reg is not null);
end $$;
revoke all on function public.lat_assign_release_own(text,date,text,timestamptz,timestamptz,text,text,text,timestamptz) from public,anon,authenticated;
grant execute on function public.lat_assign_release_own(text,date,text,timestamptz,timestamptz,text,text,text,timestamptz) to authenticated;
do $guard$
declare tab record; fp jsonb; fingerprints jsonb:='{}';
 rpc regprocedure:='public.lat_assign_release_own(text,date,text,timestamptz,timestamptz,text,text,text,timestamptz)'::regprocedure;
begin
 for tab in select c.oid,format('%I.%I',n.nspname,c.relname) fqname
 from pg_class c join pg_namespace n on n.oid=c.relnamespace
 where n.nspname='public' and c.relkind in('r','p') and c.relname in ('pilots','tracker_pilots','aircraft_state','aircraft_log','aircraft_bookings','company_flights','lat_assign_availability','lat_assign_qualifications','lat_assignments','lat_auto_settings','lat_auto_route_rules','lat_auto_days','lat_auto_occurrences','lat_crew_rosters','lat_late_dispatches','lat_parked_confirmations','lat_catalogue_archive_20261224','lat_catalogue_provenance_20261224') order by c.oid
 loop
  execute format('select jsonb_build_array(count(*),md5(coalesce(string_agg(md5(to_jsonb(x)::text),'''' order by md5(to_jsonb(x)::text)),''''))) from %s x',tab.fqname) into fp;
  fingerprints:=fingerprints||jsonb_build_object(tab.fqname,fp);
 end loop;
 if fingerprints is distinct from current_setting('lat.cancel_guard')::jsonb then raise exception 'LAT_DONNEES_MODIFIEES';end if;
 if has_function_privilege('anon',rpc,'EXECUTE') or not has_function_privilege('authenticated',rpc,'EXECUTE') or has_table_privilege('authenticated','public.lat_assignment_declines','SELECT') or has_table_privilege('authenticated','public.lat_assignment_declines','INSERT') then raise exception 'LAT_PRIVILEGES_INCORRECTS';end if;
 if not exists(select 1 from pg_class where oid='public.lat_assignment_declines'::regclass and relrowsecurity) then raise exception 'LAT_RLS_INCORRECT';end if;
end $guard$;
notify pgrst,'reload schema';
commit;
select 'LAT_ANNULATION_PILOTE_INSTALLEE_DONNEES_INCHANGEES' resultat,18 tables_controlees,
has_function_privilege('authenticated','public.lat_assign_release_own(text,date,text,timestamptz,timestamptz,text,text,text,timestamptz)','EXECUTE') pilotes,
not has_function_privilege('anon','public.lat_assign_release_own(text,date,text,timestamptz,timestamptz,text,text,text,timestamptz)','EXECUTE') prive;
