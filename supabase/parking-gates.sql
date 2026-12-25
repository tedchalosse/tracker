-- Optional Tracker gate memory. No change to existing flight/booking/assignment
-- state. The desktop verifies the local simulator pose; the server verifies
-- ownership and completion independently. It cannot itself attest MSFS telemetry.
begin;
do $guard$
declare tab record; fp jsonb; fingerprints jsonb:='{}';
begin
 for tab in select c.oid,format('%I.%I',n.nspname,c.relname) fqname from pg_class c join pg_namespace n on n.oid=c.relnamespace
 where n.nspname='public' and c.relkind in('r','p') and c.relname in ('pilots','tracker_pilots','aircraft_state','aircraft_log','aircraft_bookings','company_flights','lat_assign_availability','lat_assign_qualifications','lat_assignments','lat_auto_settings','lat_auto_route_rules','lat_auto_days','lat_auto_occurrences','lat_crew_rosters','lat_late_dispatches','lat_parked_confirmations','lat_catalogue_archive_20261224','lat_catalogue_provenance_20261224','lat_assignment_declines','lat_programme_cancellations','lat_flex_days','lat_assignment_decline_reconsiderations','discord_webhooks','discord_planning_msgs','discord_planning_state','discord_planning_queue','lat_discord_airborne') order by c.oid
 loop
 execute 'lock table '||tab.fqname||' in share mode nowait';
 execute format('select jsonb_build_array(count(*),md5(coalesce(string_agg(md5(to_jsonb(x)::text),'''' order by md5(to_jsonb(x)::text)),''''))) from %s x',tab.fqname) into fp;
 fingerprints:=fingerprints||jsonb_build_object(tab.fqname,fp);
 end loop;
 if (select count(*) from jsonb_object_keys(fingerprints))<>27 then raise exception 'LAT_PROGRAMME_TEST46_REQUIS';end if;
 perform set_config('lat.parking_guard',fingerprints::text,true);
end $guard$;
create table if not exists public.lat_parking_gates(
 reg text primary key check (reg ~ '^[A-Z0-9-]{3,10}$'),
 airport text check (airport ~ '^[A-Z0-9]{4}
);
alter table public.lat_parking_gates enable row level security;
revoke all on public.lat_parking_gates from public,anon,authenticated;
-- The gate must be tied to the latest own real completed flight, exact same
-- state timestamp, and observed within the actual completion window.
create or replace function public.lat_parking_gate_record(p_reg text,p_log_id bigint,p_airport text,p_gate text,p_observed_at timestamptz)
returns boolean language plpgsql security definer set search_path='' as $$
declare s public.aircraft_state; l public.aircraft_log; who uuid:=auth.uid();
begin
 if not public.lat_assign_actor(who) then return false;end if;
 if p_reg is null or p_reg !~ '^[A-Z0-9-]{3,10}$' or p_airport is null or p_airport !~ '^[A-Z0-9]{4}$' or p_gate is null or p_gate !~ '^(Gate [0-9]{1,5}[A-Z]?|[A-Z][0-9]{1,5}[A-Z]?)$' or p_observed_at is null or p_observed_at<now()-interval '2 minutes' or p_observed_at>now()+interval '5 seconds' then return false;end if;
 select * into s from public.aircraft_state where reg=p_reg and active for update;
 if not found or s.location is distinct from p_airport then return false;end if;
 select * into l from public.aircraft_log where reg=p_reg and kind='vol' order by id desc limit 1;
 if not found or l.id is distinct from p_log_id or l.user_id is distinct from who or l.arr is distinct from p_airport or l.rate is null or l.minutes<=0
 or l.at<now()-interval '2 minutes' or p_observed_at<l.at-interval '60 seconds' or p_observed_at>l.at+interval '60 seconds'
 or s.last_flight->>'callsign' is distinct from l.callsign or s.last_flight->>'dep' is distinct from l.dep or s.last_flight->>'arr' is distinct from l.arr or (s.last_flight->>'at')::timestamptz is distinct from l.at or s.updated_at is distinct from l.at
 or exists(select 1 from public.aircraft_log x where x.reg=p_reg and x.id>l.id and x.kind='direction')
 or exists(select 1 from public.lat_discord_airborne h where h.reg=p_reg and h.seen_at>l.at)
 or exists(select 1 from public.aircraft_bookings b where b.reg=p_reg and b.kind='vol' and b.until>now() and b.user_id<>who)
 then return false;end if;
 insert into public.lat_parking_gates as g(reg,airport,gate,observed_at,flight_log_id,state_at,invalidated_at)
 values(p_reg,p_airport,p_gate,p_observed_at,l.id,s.updated_at,null)
 on conflict(reg) do update set airport=excluded.airport,gate=excluded.gate,observed_at=excluded.observed_at,flight_log_id=excluded.flight_log_id,state_at=excluded.state_at,invalidated_at=null
 where coalesce(g.flight_log_id,0)<excluded.flight_log_id and (g.invalidated_at is null or g.invalidated_at<=l.at);
 return found;
end $$;
-- When actual tracking starts, previous parking cannot be assumed current.
-- Only the active owner of the actual aircraft booking can mark it unknown;
-- no coordinates or gate supplied and no modification of shared flight state.
create or replace function public.lat_parking_gate_invalidate(p_reg text)
returns boolean language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid();
begin
 if not public.lat_assign_actor(who) then return false;end if;
 perform 1 from public.aircraft_state s where s.reg=p_reg and s.active for update;
 if not found or not exists(select 1 from public.aircraft_bookings b where b.reg=p_reg and b.kind='vol' and b.user_id=who and b.until>now()) then return false;end if;
 insert into public.lat_parking_gates as g(reg,invalidated_at) values(p_reg,now())
 on conflict(reg) do update set invalidated_at=excluded.invalidated_at;
 return true;
end $$;
-- Last observed gate (not a guarantee of current occupancy). No old gate after
-- a new real flight, moved/changed state, retired airframe, or newer air signal.
create or replace function public.lat_parking_gate_read(p_reg text default null)
returns table(reg text,airport text,label text,observed_at timestamptz,state_at timestamptz)
language sql stable security definer set search_path='' as $$
 select g.reg,g.airport,g.gate,g.observed_at,g.state_at
 from public.lat_parking_gates g join public.aircraft_state s on s.reg=g.reg
 join public.aircraft_log l on l.id=g.flight_log_id and l.reg=g.reg and l.kind='vol'
 where public.lat_assign_actor(auth.uid()) and (p_reg is null or p_reg=g.reg) and g.invalidated_at is null
 and s.active and s.location=g.airport and s.updated_at=g.state_at and l.arr=g.airport
 and s.last_flight->>'callsign'=l.callsign and s.last_flight->>'dep'=l.dep and s.last_flight->>'arr'=l.arr and (s.last_flight->>'at')::timestamptz=l.at
 and not exists(select 1 from public.aircraft_log x where x.reg=g.reg and x.id>g.flight_log_id and x.kind in('vol','direction'))
 and not exists(select 1 from public.lat_discord_airborne h where h.reg=g.reg and h.seen_at>l.at)
 order by g.reg
$$;
revoke all on function public.lat_parking_gate_record(text,bigint,text,text,timestamptz),public.lat_parking_gate_read(text),public.lat_parking_gate_invalidate(text) from public,anon,authenticated;
grant execute on function public.lat_parking_gate_record(text,bigint,text,text,timestamptz),public.lat_parking_gate_read(text),public.lat_parking_gate_invalidate(text) to authenticated;
do $guard$
declare tab record; fp jsonb; fingerprints jsonb:='{}';
begin
 for tab in select c.oid,format('%I.%I',n.nspname,c.relname) fqname from pg_class c join pg_namespace n on n.oid=c.relnamespace
 where n.nspname='public' and c.relkind in('r','p') and c.relname in ('pilots','tracker_pilots','aircraft_state','aircraft_log','aircraft_bookings','company_flights','lat_assign_availability','lat_assign_qualifications','lat_assignments','lat_auto_settings','lat_auto_route_rules','lat_auto_days','lat_auto_occurrences','lat_crew_rosters','lat_late_dispatches','lat_parked_confirmations','lat_catalogue_archive_20261224','lat_catalogue_provenance_20261224','lat_assignment_declines','lat_programme_cancellations','lat_flex_days','lat_assignment_decline_reconsiderations','discord_webhooks','discord_planning_msgs','discord_planning_state','discord_planning_queue','lat_discord_airborne') order by c.oid
 loop
 execute 'lock table '||tab.fqname||' in share mode nowait';
 execute format('select jsonb_build_array(count(*),md5(coalesce(string_agg(md5(to_jsonb(x)::text),'''' order by md5(to_jsonb(x)::text)),''''))) from %s x',tab.fqname) into fp;
 fingerprints:=fingerprints||jsonb_build_object(tab.fqname,fp);
 end loop;
 if fingerprints is distinct from current_setting('lat.parking_guard')::jsonb then raise exception 'LAT_DONNEES_MODIFIEES';end if;
 if has_table_privilege('authenticated','public.lat_parking_gates','SELECT') or has_function_privilege('anon','public.lat_parking_gate_record(text,bigint,text,text,timestamptz)','EXECUTE') then raise exception 'LAT_PRIVILEGES_INCORRECTS';end if;
end $guard$;
commit;
select 'LAT_POSTES_OBSERVES_INSTALLE_DONNEES_INCHANGEES' resultat,27 tables_controlees;
),
 gate text check (gate ~ '^(Gate [0-9]{1,5}[A-Z]?|[A-Z][0-9]{1,5}[A-Z]?)
);
alter table public.lat_parking_gates enable row level security;
revoke all on public.lat_parking_gates from public,anon,authenticated;
-- The gate must be tied to the latest own real completed flight, exact same
-- state timestamp, and observed within the actual completion window.
create or replace function public.lat_parking_gate_record(p_reg text,p_log_id bigint,p_airport text,p_gate text,p_observed_at timestamptz)
returns boolean language plpgsql security definer set search_path='' as $$
declare s public.aircraft_state; l public.aircraft_log; who uuid:=auth.uid();
begin
 if not public.lat_assign_actor(who) then return false;end if;
 if p_reg is null or p_reg !~ '^[A-Z0-9-]{3,10}$' or p_airport is null or p_airport !~ '^[A-Z0-9]{4}$' or p_gate is null or p_gate !~ '^(Gate [0-9]{1,5}[A-Z]?|[A-Z][0-9]{1,5}[A-Z]?)$' or p_observed_at is null or p_observed_at<now()-interval '2 minutes' or p_observed_at>now()+interval '5 seconds' then return false;end if;
 select * into s from public.aircraft_state where reg=p_reg and active for update;
 if not found or s.location is distinct from p_airport then return false;end if;
 select * into l from public.aircraft_log where reg=p_reg and kind='vol' order by id desc limit 1;
 if not found or l.id is distinct from p_log_id or l.user_id is distinct from who or l.arr is distinct from p_airport or l.rate is null or l.minutes<=0
 or l.at<now()-interval '2 minutes' or p_observed_at<l.at-interval '60 seconds' or p_observed_at>l.at+interval '60 seconds'
 or s.last_flight->>'callsign' is distinct from l.callsign or s.last_flight->>'dep' is distinct from l.dep or s.last_flight->>'arr' is distinct from l.arr or (s.last_flight->>'at')::timestamptz is distinct from l.at or s.updated_at is distinct from l.at
 or exists(select 1 from public.aircraft_log x where x.reg=p_reg and x.id>l.id and x.kind='direction')
 or exists(select 1 from public.lat_discord_airborne h where h.reg=p_reg and h.seen_at>l.at)
 or exists(select 1 from public.aircraft_bookings b where b.reg=p_reg and b.kind='vol' and b.until>now() and b.user_id<>who)
 then return false;end if;
 insert into public.lat_parking_gates as g(reg,airport,gate,observed_at,flight_log_id,state_at,invalidated_at)
 values(p_reg,p_airport,p_gate,p_observed_at,l.id,s.updated_at,null)
 on conflict(reg) do update set airport=excluded.airport,gate=excluded.gate,observed_at=excluded.observed_at,flight_log_id=excluded.flight_log_id,state_at=excluded.state_at,invalidated_at=null
 where g.flight_log_id<excluded.flight_log_id and (g.invalidated_at is null or g.invalidated_at<=l.at);
 return found;
end $$;
-- When actual tracking starts, previous parking cannot be assumed current.
-- Only the active owner of the actual aircraft booking can mark it unknown;
-- no coordinates or gate supplied and no modification of shared flight state.
create or replace function public.lat_parking_gate_invalidate(p_reg text)
returns boolean language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid();
begin
 if not public.lat_assign_actor(who) then return false;end if;
 perform 1 from public.aircraft_state s where s.reg=p_reg and s.active for update;
 if not found or not exists(select 1 from public.aircraft_bookings b where b.reg=p_reg and b.kind='vol' and b.user_id=who and b.until>now()) then return false;end if;
 update public.lat_parking_gates set invalidated_at=now() where reg=p_reg and invalidated_at is null;
 return found;
end $$;
-- Last observed gate (not a guarantee of current occupancy). No old gate after
-- a new real flight, moved/changed state, retired airframe, or newer air signal.
create or replace function public.lat_parking_gate_read(p_reg text default null)
returns table(reg text,airport text,label text,observed_at timestamptz,state_at timestamptz)
language sql stable security definer set search_path='' as $$
 select g.reg,g.airport,g.gate,g.observed_at,g.state_at
 from public.lat_parking_gates g join public.aircraft_state s on s.reg=g.reg
 join public.aircraft_log l on l.id=g.flight_log_id and l.reg=g.reg and l.kind='vol'
 where public.lat_assign_actor(auth.uid()) and (p_reg is null or p_reg=g.reg) and g.invalidated_at is null
 and s.active and s.location=g.airport and s.updated_at=g.state_at and l.arr=g.airport
 and s.last_flight->>'callsign'=l.callsign and s.last_flight->>'dep'=l.dep and s.last_flight->>'arr'=l.arr and (s.last_flight->>'at')::timestamptz=l.at
 and not exists(select 1 from public.aircraft_log x where x.reg=g.reg and x.id>g.flight_log_id and x.kind in('vol','direction'))
 and not exists(select 1 from public.lat_discord_airborne h where h.reg=g.reg and h.seen_at>l.at)
 order by g.reg
$$;
revoke all on function public.lat_parking_gate_record(text,bigint,text,text,timestamptz),public.lat_parking_gate_read(text),public.lat_parking_gate_invalidate(text) from public,anon,authenticated;
grant execute on function public.lat_parking_gate_record(text,bigint,text,text,timestamptz),public.lat_parking_gate_read(text),public.lat_parking_gate_invalidate(text) to authenticated;
do $guard$
declare tab record; fp jsonb; fingerprints jsonb:='{}';
begin
 for tab in select c.oid,format('%I.%I',n.nspname,c.relname) fqname from pg_class c join pg_namespace n on n.oid=c.relnamespace
 where n.nspname='public' and c.relkind in('r','p') and c.relname in ('pilots','tracker_pilots','aircraft_state','aircraft_log','aircraft_bookings','company_flights','lat_assign_availability','lat_assign_qualifications','lat_assignments','lat_auto_settings','lat_auto_route_rules','lat_auto_days','lat_auto_occurrences','lat_crew_rosters','lat_late_dispatches','lat_parked_confirmations','lat_catalogue_archive_20261224','lat_catalogue_provenance_20261224','lat_assignment_declines','lat_programme_cancellations','lat_flex_days','lat_assignment_decline_reconsiderations','discord_webhooks','discord_planning_msgs','discord_planning_state','discord_planning_queue','lat_discord_airborne') order by c.oid
 loop
 execute 'lock table '||tab.fqname||' in share mode nowait';
 execute format('select jsonb_build_array(count(*),md5(coalesce(string_agg(md5(to_jsonb(x)::text),'''' order by md5(to_jsonb(x)::text)),''''))) from %s x',tab.fqname) into fp;
 fingerprints:=fingerprints||jsonb_build_object(tab.fqname,fp);
 end loop;
 if fingerprints is distinct from current_setting('lat.parking_guard')::jsonb then raise exception 'LAT_DONNEES_MODIFIEES';end if;
 if has_table_privilege('authenticated','public.lat_parking_gates','SELECT') or has_function_privilege('anon','public.lat_parking_gate_record(text,bigint,text,text,timestamptz)','EXECUTE') then raise exception 'LAT_PRIVILEGES_INCORRECTS';end if;
end $guard$;
commit;
select 'LAT_POSTES_OBSERVES_INSTALLE_DONNEES_INCHANGEES' resultat,27 tables_controlees;
),
 observed_at timestamptz,
 flight_log_id bigint,
 state_at timestamptz,
 invalidated_at timestamptz,
 -- A tombstone contains no gate or flight observation. It prevents a delayed
 -- arrival response from adding a supposed parking place after new tracking.
 check ((airport is not null and gate is not null and observed_at is not null and flight_log_id is not null and state_at is not null) or
        (airport is null and gate is null and observed_at is null and flight_log_id is null and state_at is null and invalidated_at is not null))
);
alter table public.lat_parking_gates enable row level security;
revoke all on public.lat_parking_gates from public,anon,authenticated;
-- The gate must be tied to the latest own real completed flight, exact same
-- state timestamp, and observed within the actual completion window.
create or replace function public.lat_parking_gate_record(p_reg text,p_log_id bigint,p_airport text,p_gate text,p_observed_at timestamptz)
returns boolean language plpgsql security definer set search_path='' as $$
declare s public.aircraft_state; l public.aircraft_log; who uuid:=auth.uid();
begin
 if not public.lat_assign_actor(who) then return false;end if;
 if p_reg is null or p_reg !~ '^[A-Z0-9-]{3,10}$' or p_airport is null or p_airport !~ '^[A-Z0-9]{4}$' or p_gate is null or p_gate !~ '^(Gate [0-9]{1,5}[A-Z]?|[A-Z][0-9]{1,5}[A-Z]?)$' or p_observed_at is null or p_observed_at<now()-interval '2 minutes' or p_observed_at>now()+interval '5 seconds' then return false;end if;
 select * into s from public.aircraft_state where reg=p_reg and active for update;
 if not found or s.location is distinct from p_airport then return false;end if;
 select * into l from public.aircraft_log where reg=p_reg and kind='vol' order by id desc limit 1;
 if not found or l.id is distinct from p_log_id or l.user_id is distinct from who or l.arr is distinct from p_airport or l.rate is null or l.minutes<=0
 or l.at<now()-interval '2 minutes' or p_observed_at<l.at-interval '60 seconds' or p_observed_at>l.at+interval '60 seconds'
 or s.last_flight->>'callsign' is distinct from l.callsign or s.last_flight->>'dep' is distinct from l.dep or s.last_flight->>'arr' is distinct from l.arr or (s.last_flight->>'at')::timestamptz is distinct from l.at or s.updated_at is distinct from l.at
 or exists(select 1 from public.aircraft_log x where x.reg=p_reg and x.id>l.id and x.kind='direction')
 or exists(select 1 from public.lat_discord_airborne h where h.reg=p_reg and h.seen_at>l.at)
 or exists(select 1 from public.aircraft_bookings b where b.reg=p_reg and b.kind='vol' and b.until>now() and b.user_id<>who)
 then return false;end if;
 insert into public.lat_parking_gates as g(reg,airport,gate,observed_at,flight_log_id,state_at,invalidated_at)
 values(p_reg,p_airport,p_gate,p_observed_at,l.id,s.updated_at,null)
 on conflict(reg) do update set airport=excluded.airport,gate=excluded.gate,observed_at=excluded.observed_at,flight_log_id=excluded.flight_log_id,state_at=excluded.state_at,invalidated_at=null
 where g.flight_log_id<excluded.flight_log_id and (g.invalidated_at is null or g.invalidated_at<=l.at);
 return found;
end $$;
-- When actual tracking starts, previous parking cannot be assumed current.
-- Only the active owner of the actual aircraft booking can mark it unknown;
-- no coordinates or gate supplied and no modification of shared flight state.
create or replace function public.lat_parking_gate_invalidate(p_reg text)
returns boolean language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid();
begin
 if not public.lat_assign_actor(who) then return false;end if;
 perform 1 from public.aircraft_state s where s.reg=p_reg and s.active for update;
 if not found or not exists(select 1 from public.aircraft_bookings b where b.reg=p_reg and b.kind='vol' and b.user_id=who and b.until>now()) then return false;end if;
 update public.lat_parking_gates set invalidated_at=now() where reg=p_reg and invalidated_at is null;
 return found;
end $$;
-- Last observed gate (not a guarantee of current occupancy). No old gate after
-- a new real flight, moved/changed state, retired airframe, or newer air signal.
create or replace function public.lat_parking_gate_read(p_reg text default null)
returns table(reg text,airport text,label text,observed_at timestamptz,state_at timestamptz)
language sql stable security definer set search_path='' as $$
 select g.reg,g.airport,g.gate,g.observed_at,g.state_at
 from public.lat_parking_gates g join public.aircraft_state s on s.reg=g.reg
 join public.aircraft_log l on l.id=g.flight_log_id and l.reg=g.reg and l.kind='vol'
 where public.lat_assign_actor(auth.uid()) and (p_reg is null or p_reg=g.reg) and g.invalidated_at is null
 and s.active and s.location=g.airport and s.updated_at=g.state_at and l.arr=g.airport
 and s.last_flight->>'callsign'=l.callsign and s.last_flight->>'dep'=l.dep and s.last_flight->>'arr'=l.arr and (s.last_flight->>'at')::timestamptz=l.at
 and not exists(select 1 from public.aircraft_log x where x.reg=g.reg and x.id>g.flight_log_id and x.kind in('vol','direction'))
 and not exists(select 1 from public.lat_discord_airborne h where h.reg=g.reg and h.seen_at>l.at)
 order by g.reg
$$;
revoke all on function public.lat_parking_gate_record(text,bigint,text,text,timestamptz),public.lat_parking_gate_read(text),public.lat_parking_gate_invalidate(text) from public,anon,authenticated;
grant execute on function public.lat_parking_gate_record(text,bigint,text,text,timestamptz),public.lat_parking_gate_read(text),public.lat_parking_gate_invalidate(text) to authenticated;
do $guard$
declare tab record; fp jsonb; fingerprints jsonb:='{}';
begin
 for tab in select c.oid,format('%I.%I',n.nspname,c.relname) fqname from pg_class c join pg_namespace n on n.oid=c.relnamespace
 where n.nspname='public' and c.relkind in('r','p') and c.relname in ('pilots','tracker_pilots','aircraft_state','aircraft_log','aircraft_bookings','company_flights','lat_assign_availability','lat_assign_qualifications','lat_assignments','lat_auto_settings','lat_auto_route_rules','lat_auto_days','lat_auto_occurrences','lat_crew_rosters','lat_late_dispatches','lat_parked_confirmations','lat_catalogue_archive_20261224','lat_catalogue_provenance_20261224','lat_assignment_declines','lat_programme_cancellations','lat_flex_days','lat_assignment_decline_reconsiderations','discord_webhooks','discord_planning_msgs','discord_planning_state','discord_planning_queue','lat_discord_airborne') order by c.oid
 loop
 execute 'lock table '||tab.fqname||' in share mode nowait';
 execute format('select jsonb_build_array(count(*),md5(coalesce(string_agg(md5(to_jsonb(x)::text),'''' order by md5(to_jsonb(x)::text)),''''))) from %s x',tab.fqname) into fp;
 fingerprints:=fingerprints||jsonb_build_object(tab.fqname,fp);
 end loop;
 if fingerprints is distinct from current_setting('lat.parking_guard')::jsonb then raise exception 'LAT_DONNEES_MODIFIEES';end if;
 if has_table_privilege('authenticated','public.lat_parking_gates','SELECT') or has_function_privilege('anon','public.lat_parking_gate_record(text,bigint,text,text,timestamptz)','EXECUTE') then raise exception 'LAT_PRIVILEGES_INCORRECTS';end if;
end $guard$;
commit;
select 'LAT_POSTES_OBSERVES_INSTALLE_DONNEES_INCHANGEES' resultat,27 tables_controlees;
