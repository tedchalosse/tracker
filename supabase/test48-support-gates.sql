-- LAT Tracker Test.48: activation atomique des modules optionnels assistance et postes observés.
-- Les deux migrations sont reprises à l’identique, hors limites transactionnelles et reçus.
-- Ne pas exécuter tant que la sauvegarde et l’arrêt de la maintenance sont à confirmer.
begin;
-- Les Ailes Tricolores - assistance équipage volontaire.
-- Aucun diagnostic envoyé sans action explicite du pilote. Seulement un code
-- prédéfini et, si confirmé par le serveur, son secteur exact. Pas de chemin
-- de fichiers, mot de passe, ID SimBrief, OFP, position ou log brut.
do $guard$
declare tab record; f jsonb; fingerprints jsonb:='{}';
begin
 if to_regprocedure('public.lat_assign_actor(uuid)') is null or to_regprocedure('public.lat_assign_direction()') is null or to_regclass('public.lat_assignments') is null then raise exception 'LAT_MODULES_REQUIS';end if;
 for tab in select c.oid,format('%I.%I',n.nspname,c.relname) fqname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in('r','p') and c.relname in ('pilots','tracker_pilots','aircraft_state','aircraft_log','aircraft_bookings','company_flights','lat_assign_availability','lat_assign_qualifications','lat_assignments','lat_auto_settings','lat_auto_route_rules','lat_auto_days','lat_auto_occurrences','lat_crew_rosters','lat_late_dispatches','lat_parked_confirmations','lat_catalogue_archive_20261224','lat_catalogue_provenance_20261224','lat_assignment_declines','lat_programme_cancellations','lat_flex_days','lat_assignment_decline_reconsiderations','discord_webhooks','discord_planning_msgs','discord_planning_state','discord_planning_queue','lat_discord_airborne') order by c.oid
 loop execute 'lock table '||tab.fqname||' in share mode nowait'; execute format('select jsonb_build_array(count(*),md5(coalesce(string_agg(md5(to_jsonb(x)::text),'''' order by md5(to_jsonb(x)::text)),''''))) from %s x',tab.fqname) into f; fingerprints:=fingerprints||jsonb_build_object(tab.fqname,f);end loop;
 if (select count(*) from jsonb_object_keys(fingerprints))<>27 then raise exception 'LAT_TABLES_REQUISES_ABSENTES';end if;
 perform set_config('lat.support.guard',fingerprints::text,true);
end $guard$;
create table if not exists public.lat_pilot_support(
 id bigint generated always as identity primary key,
 pilot_id uuid not null references public.pilots(id) on delete cascade,
 day date not null, scope_key text not null,
 flight_number text, reg text,
 code text not null check(code in ('PLANNING_EMPTY','PLANNING_UNAVAILABLE','RESERVATION_UNCONFIRMED','OFP_UNAVAILABLE','OFP_FLIGHT','OFP_REG','OFP_TYPE','OFP_ROUTE','OFP_TIME','OFP_STALE','OFP_USED','OFP_INVALID','AIRCRAFT_MISSING','AIRCRAFT_UNKNOWN','LIVERY_MISSING','LIVERY_UNKNOWN','MSFS_NOT_CONNECTED','MSFS_LAUNCH_FAILED','START_BLOCKED')),
 status text not null default 'open' check(status in ('open','resolved')),
 first_reported_at timestamptz not null default now(), last_reported_at timestamptz not null default now(),
 reports int not null default 1 check(reports between 1 and 9999),
 resolved_at timestamptz, resolved_by uuid references public.pilots(id) on delete set null,
 unique(pilot_id,day,scope_key,code),
 check ((flight_number is null and reg is null and scope_key='planning') or
 (flight_number~'^LAT[0-9]{2,4}[A-Z]?$' and reg~'^[A-Z0-9-]{3,10}$' and scope_key=flight_number||'/'||reg)),
 check (status='open' and resolved_at is null and resolved_by is null or status='resolved' and resolved_at is not null)
);
alter table public.lat_pilot_support enable row level security;
revoke all on public.lat_pilot_support from public,anon,authenticated;
revoke all on sequence public.lat_pilot_support_id_seq from public,anon,authenticated;
create or replace function public.lat_support_report(p_code text,p_day date,p_flight text default null,p_reg text default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); today date:=(now() at time zone 'UTC')::date; scope text; x public.lat_pilot_support;
begin
 if not public.lat_assign_actor(me) then raise exception 'PILOTE_NON_AUTORISE' using errcode='42501';end if;
 if p_code is null or p_code not in ('PLANNING_EMPTY','PLANNING_UNAVAILABLE','RESERVATION_UNCONFIRMED','OFP_UNAVAILABLE','OFP_FLIGHT','OFP_REG','OFP_TYPE','OFP_ROUTE','OFP_TIME','OFP_STALE','OFP_USED','OFP_INVALID','AIRCRAFT_MISSING','AIRCRAFT_UNKNOWN','LIVERY_MISSING','LIVERY_UNKNOWN','MSFS_NOT_CONNECTED','MSFS_LAUNCH_FAILED','START_BLOCKED') or p_day is null or p_day not between today-1 and today+1 then raise exception 'DIAGNOSTIC_INVALIDE' using errcode='22023';end if;
 if p_flight is null and p_reg is null then
  if p_code not in ('PLANNING_EMPTY','PLANNING_UNAVAILABLE','RESERVATION_UNCONFIRMED') then raise exception 'SECTEUR_NON_CONFIRME' using errcode='22023';end if;
  scope:='planning';
 else
  if p_flight is null or p_reg is null or p_flight!~'^LAT[0-9]{2,4}[A-Z]?$' or p_reg!~'^[A-Z0-9-]{3,10}$' then raise exception 'DIAGNOSTIC_INVALIDE' using errcode='22023';end if;
  if not exists(select 1 from public.lat_assignments a where a.pilot_id=me and a.departure_date=p_day and a.flight_number=p_flight and a.reg=p_reg and a.state='planned') then raise exception 'SECTEUR_NON_CONFIRME' using errcode='42501';end if;
  scope:=p_flight||'/'||p_reg;
 end if;
 -- Rate limit the distinct issues a pilot can send per UTC day. Repeated clicks
 -- update only that pilot's matching issue; no synthetic report, booking or flight.
 if (select count(*) from public.lat_pilot_support where pilot_id=me and day=p_day)>=20 and not exists(select 1 from public.lat_pilot_support where pilot_id=me and day=p_day and scope_key=scope and code=p_code) then raise exception 'TROP_DE_DIAGNOSTICS' using errcode='22023';end if;
 insert into public.lat_pilot_support(pilot_id,day,scope_key,flight_number,reg,code) values(me,p_day,scope,p_flight,p_reg,p_code)
 on conflict(pilot_id,day,scope_key,code) do update set
  last_reported_at=now(),reports=least(9999,public.lat_pilot_support.reports+1),status='open',resolved_at=null,resolved_by=null
 returning * into x;
 return jsonb_build_object('id',x.id,'status',x.status,'code',x.code,'reported_at',x.last_reported_at);
end $$;
create or replace function public.lat_support_read_own() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare me uuid:=auth.uid(); rows jsonb;
begin
 if not public.lat_assign_actor(me) then raise exception 'PILOTE_NON_AUTORISE' using errcode='42501';end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'day',x.day,'flight',x.flight_number,'reg',x.reg,'code',x.code,'status',x.status,'last_reported_at',x.last_reported_at,'reports',x.reports,'resolved_at',x.resolved_at) order by x.last_reported_at desc,x.id desc),'[]'::jsonb) into rows
 from (select * from public.lat_pilot_support where pilot_id=me and last_reported_at>now()-interval '30 days' order by last_reported_at desc,id desc limit 30)x;
 return jsonb_build_object('rows',rows);
end $$;
create or replace function public.lat_support_read_direction() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare rows jsonb;
begin
 if not public.lat_assign_direction() then raise exception 'DIRECTION_SEULEMENT' using errcode='42501';end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'pilot',public.lat_assign_matricule(x.pilot_id),'pseudo',p.pseudo,
 'day',x.day,'flight',x.flight_number,'reg',x.reg,'code',x.code,'status',x.status,'last_reported_at',x.last_reported_at,'reports',x.reports,'resolved_at',x.resolved_at) order by (x.status='open') desc,x.last_reported_at desc,x.id desc),'[]'::jsonb) into rows
 from (select * from public.lat_pilot_support where status='open' or last_reported_at>now()-interval '30 days' order by (status='open') desc,last_reported_at desc,id desc limit 100)x
 join public.pilots p on p.id=x.pilot_id;
 return jsonb_build_object('rows',rows,'as_of',now());
end $$;
create or replace function public.lat_support_resolve(p_id bigint) returns boolean
language plpgsql security definer set search_path='' as $$
begin
 if not public.lat_assign_direction() then raise exception 'DIRECTION_SEULEMENT' using errcode='42501';end if;
 if p_id is null or p_id<=0 then raise exception 'DIAGNOSTIC_INVALIDE' using errcode='22023';end if;
 update public.lat_pilot_support set status='resolved',resolved_at=now(),resolved_by=auth.uid() where id=p_id and status='open';
 return found;
end $$;
revoke all on function public.lat_support_report(text,date,text,text),public.lat_support_read_own(),public.lat_support_read_direction(),public.lat_support_resolve(bigint) from public,anon,authenticated;
grant execute on function public.lat_support_report(text,date,text,text),public.lat_support_read_own(),public.lat_support_read_direction(),public.lat_support_resolve(bigint) to authenticated;
do $verify$
declare tab record; f jsonb; fingerprints jsonb:='{}';
begin
 for tab in select c.oid,format('%I.%I',n.nspname,c.relname) fqname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in('r','p') and c.relname in ('pilots','tracker_pilots','aircraft_state','aircraft_log','aircraft_bookings','company_flights','lat_assign_availability','lat_assign_qualifications','lat_assignments','lat_auto_settings','lat_auto_route_rules','lat_auto_days','lat_auto_occurrences','lat_crew_rosters','lat_late_dispatches','lat_parked_confirmations','lat_catalogue_archive_20261224','lat_catalogue_provenance_20261224','lat_assignment_declines','lat_programme_cancellations','lat_flex_days','lat_assignment_decline_reconsiderations','discord_webhooks','discord_planning_msgs','discord_planning_state','discord_planning_queue','lat_discord_airborne') order by c.oid
 loop  execute format('select jsonb_build_array(count(*),md5(coalesce(string_agg(md5(to_jsonb(x)::text),'''' order by md5(to_jsonb(x)::text)),''''))) from %s x',tab.fqname) into f; fingerprints:=fingerprints||jsonb_build_object(tab.fqname,f);end loop;
 if fingerprints is distinct from current_setting('lat.support.guard')::jsonb then raise exception 'LAT_DONNEES_MODIFIEES';end if;
 if has_table_privilege('authenticated','public.lat_pilot_support','select') or has_table_privilege('authenticated','public.lat_pilot_support','insert') or has_function_privilege('anon','public.lat_support_report(text,date,text,text)','execute') or has_function_privilege('anon','public.lat_support_read_direction()','execute') then raise exception 'LAT_PRIVILEGES_INCORRECTS';end if;
end $verify$;

-- Optional Tracker gate memory. No change to existing flight/booking/assignment
-- state. The desktop verifies the local simulator pose; the server verifies
-- ownership and completion independently. It cannot itself attest MSFS telemetry.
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
 airport text check (airport ~ '^[A-Z0-9]{4}$'),
 gate text check (gate ~ '^(Gate [0-9]{1,5}[A-Z]?|[A-Z][0-9]{1,5}[A-Z]?)$'),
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
select 'LAT_TEST48_ASSISTANCE_POSTES_INSTALLES_DONNEES_INCHANGEES' resultat,27 tables_controlees;
