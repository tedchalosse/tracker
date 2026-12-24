-- LES AILES TRICOLORES | Correctif serveur du planning Test.26
-- Projet Supabase afv-chat, branche main PRODUCTION (uniquement).
-- Script intégral : copier tout, exécuter une seule fois.
-- Remplace uniquement le calcul prévisionnel, sans modifier les données.
-- En cas de conflit, l'intégralité de la transaction est annulée.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='90s';
LOCK TABLE public.pilots,public.tracker_pilots,public.aircraft_state,public.aircraft_log,public.aircraft_bookings,public.company_flights,public.lat_assign_availability,public.lat_assign_qualifications,public.lat_assignments,public.lat_auto_settings,public.lat_auto_route_rules,public.lat_auto_days,public.lat_auto_occurrences,public.lat_crew_rosters,public.lat_late_dispatches,public.lat_parked_confirmations IN SHARE MODE NOWAIT;
SELECT set_config('lat.variete_guard',(jsonb_build_object('pilots',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.pilots x),'tracker_pilots',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.tracker_pilots x),'aircraft_state',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.aircraft_state x),'aircraft_log',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.aircraft_log x),'aircraft_bookings',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.aircraft_bookings x),'company_flights',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.company_flights x),'lat_assign_availability',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_assign_availability x),'lat_assign_qualifications',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_assign_qualifications x),'lat_assignments',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_assignments x),'lat_auto_settings',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_auto_settings x),'lat_auto_route_rules',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_auto_route_rules x),'lat_auto_days',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_auto_days x),'lat_auto_occurrences',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_auto_occurrences x),'lat_crew_rosters',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_crew_rosters x),'lat_late_dispatches',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_late_dispatches x),'lat_parked_confirmations',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_parked_confirmations x)))::text,true);
DO $$ BEGIN
 IF position('for f in select z.*' in pg_get_functiondef('public.lat_roster_preview(date,date)'::regprocedure))=0
 AND position('history.route_count' in pg_get_functiondef('public.lat_roster_preview(date,date)'::regprocedure))=0
 THEN RAISE EXCEPTION 'LAT_VERSION_PLANNING_INATTENDUE'; END IF;
END $$;
create or replace function public.lat_roster_preview(p_first date,p_last date) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare today date:=(now() at time zone 'UTC')::date; d date; cfg public.lat_auto_settings;
 ac record; a record; state jsonb; cs jsonb; fleet jsonb:='{}'; pilots jsonb:='{}'; out_rows jsonb:='[]'; prior_rows jsonb:='[]'; day_history jsonb:='[]';
 dep timestamptz; arr timestamptz; prep timestamptz; finish timestamptz; release_at timestamptz; turn integer; block integer;
 loc text; ready_at timestamptz; last_arr timestamptz; last_loc text; duty_start timestamptz; block_total int; leg_count int; crew_key text; ac_key text;
begin
 if not public.lat_assign_direction() then raise exception 'DIRECTION_SEULEMENT' using errcode='42501';end if;
 if p_first is null or p_last is null or p_first<today+1 or p_last<p_first or p_last>today+14 then raise exception 'DATE_UTC_INVALIDE' using errcode='22023';end if;
 select * into cfg from public.lat_auto_settings where singleton;
 if not cfg.enabled then raise exception 'MODE_AUTO_NON_ACTIF' using errcode='22023';end if;
 -- Published services before this calculation are planning history, not proof of flown sectors.
 select coalesce(jsonb_agg(x.value),'[]'::jsonb) into prior_rows
 from public.lat_crew_rosters rr cross join lateral jsonb_array_elements(rr.rows) x
 where rr.singleton and (x.value->>'date')::date between p_first-14 and p_first-1;
 -- An existing active booking has uncertain destination; exclude the aircraft.
 -- An earlier official rotation is an explicitly projected, not observed, position.
 for a in select s.* from public.aircraft_state s where s.active and s.type in ('A319','A320','A321','A359','B738','B38M','B77W') and s.location~'^[A-Z0-9]{4}$' and s.condition>=60 and s.since_check>=0 and s.since_check<9000 and s.pending_maint=0 and not s.pending_hard and s.updated_at<=now()+interval '15 seconds' and not exists(select 1 from public.aircraft_bookings b where b.reg=s.reg and b.until>now()) order by s.reg loop
  loc:=a.location;ready_at:=a.updated_at;block_total:=0;
  -- Existing programme/assignments anywhere in the forecast interval take precedence.
  if exists(select 1 from public.lat_auto_occurrences o where o.reg=a.reg and o.departure_date>=p_first and o.departure_date<=p_last) or exists(select 1 from public.lat_assignments x where x.reg=a.reg and x.state='planned' and x.occupied_until>now() and x.departure_date>=p_first) then continue;end if;
  select o.arrival,o.occupied_until into last_loc,last_arr from public.lat_auto_occurrences o where o.reg=a.reg and o.arr_at>=a.updated_at and o.departure_date<p_first and public.lat_auto_source_valid(o) order by o.arr_at desc limit 1;
  if found then loc:=last_loc;ready_at:=greatest(ready_at,last_arr);end if;
  fleet:=fleet||jsonb_build_object(a.reg,jsonb_build_object('type',a.type,'loc',loc,'ready',ready_at,'since',a.since_check,'condition',a.condition,'anchor',a.updated_at,'date','', 'legs',0,'block',0));
 end loop;
 for d in select g::date from generate_series(p_first::timestamp,p_last::timestamp,interval '1 day') g loop
  if exists(select 1 from public.lat_auto_days z where z.departure_date=d) then continue;end if;
  if (select count(*) from public.company_flights z where z.active and extract(isodow from d)::smallint=any(z.days))>1000 then raise exception 'PROGRAMME_TROP_VOLUMINEUX' using errcode='22023';end if;
  -- Keep history fixed for this date: repeat counting applies between duties, not sectors.
  day_history:=prior_rows||out_rows;
  loop
   -- Choose a compatible aircraft AND a pilot in the same query. Continue the
   -- same duty only on the same aircraft and from the last projected arrival.
   select f.number,f.dep_airport,f.arr_airport,f.updated_at as source_at,tim.dep,tim.prep,s.key as reg,s.value as st,r.turn_min as turn,r.updated_at as rule_at,case when r.aircraft_type=f.aircraft_type then f.block_min else r.block_min end as minutes,
       v.id as slot,v.pilot_id,public.lat_assign_matricule(v.pilot_id) as matricule,pilots->(v.pilot_id::text) as cstate,pair.back as return_flight
   into ac
   from public.company_flights f
   cross join lateral (select (d+f.dep_utc::time) at time zone 'UTC' as dep,
         ((d+f.dep_utc::time) at time zone 'UTC')-interval '45 minutes' as prep) tim
   cross join jsonb_each(fleet) s join public.lat_auto_route_rules r on r.departure=f.dep_airport and r.arrival=f.arr_airport and r.aircraft_type=s.value->>'type' and r.active
   join public.lat_assign_qualifications q on q.aircraft_type=r.aircraft_type and q.active
   join public.lat_assign_availability v on v.pilot_id=q.pilot_id and v.active
   cross join lateral (select
    coalesce(array(select p.value->>'return_flight' from jsonb_each(pilots) p where p.value->>'date'=d::text and p.value->>'return_flight' is not null),array[]::text[])
    || coalesce(array(select x.value->>'flight' from jsonb_array_elements(out_rows) x where x.value->>'date'=d::text),array[]::text[])
    as excluded) reserved
   cross join lateral (select
    count(*) as duties,
    count(*) filter(where h.value->>'arrival'=f.arr_airport) as route_count,
    count(*) filter(where h.value->>'type'=r.aircraft_type) as model_count,
    max(h.value->>'date') as last_duty,
    max(h.value->>'date') filter(where h.value->>'arrival'=f.arr_airport) as last_route,
    max(h.value->>'date') filter(where h.value->>'type'=r.aircraft_type) as last_model
    from jsonb_array_elements(day_history) h
    where h.value->>'pilot'=public.lat_assign_matricule(v.pilot_id) and h.value->>'leg'='1') history
   cross join lateral (select case when coalesce(pilots->(v.pilot_id::text)->>'date','')<>d::text and cfg.max_legs>=2 then public.lat_roster_pair(d,f.dep_airport,r.aircraft_type,tim.dep,v.ends_at,least(480,cfg.max_block),cfg.min_turn,(s.value->>'condition')::numeric,(s.value->>'since')::int,reserved.excluded,f.number) end as back) pair
   where f.active and extract(isodow from d)::smallint=any(f.days)
    and not exists(select 1 from public.company_flights z where z.active and z.number<>f.number and extract(isodow from d)::smallint=any(z.days) and regexp_replace(z.number,'^LAT0+','LAT')=regexp_replace(f.number,'^LAT0+','LAT'))
    and not exists(select 1 from jsonb_array_elements(out_rows) prior where prior.value->>'date'=d::text and prior.value->>'flight'=f.number)
    and s.value->>'loc'=f.dep_airport and (s.value->>'ready')::timestamptz<=tim.prep
    and (r.aircraft_type=f.aircraft_type or r.block_min is not null)
    and (s.value->>'since')::int+(case when r.aircraft_type=f.aircraft_type then f.block_min else r.block_min end)<9000
    and (s.value->>'condition')::numeric-greatest(1,ceil((case when r.aircraft_type=f.aircraft_type then f.block_min else r.block_min end)/60.0))>=60
    and (case when s.value->>'date'=d::text then (s.value->>'legs')::int else 0 end)<cfg.max_legs
    and (case when s.value->>'date'=d::text then (s.value->>'block')::int else 0 end)+(case when r.aircraft_type=f.aircraft_type then f.block_min else r.block_min end)<=cfg.max_block
    and public.lat_assign_actor(v.pilot_id) and v.starts_at<=tim.prep and v.ends_at>=tim.dep+make_interval(mins=>(case when r.aircraft_type=f.aircraft_type then f.block_min else r.block_min end)+greatest(cfg.min_turn,r.turn_min,30+10*ceil((case when r.aircraft_type=f.aircraft_type then f.block_min else r.block_min end)/60.0)::int,case when r.aircraft_type in ('A359','B77W') then 120 else 45 end))
    and not exists(select 1 from public.aircraft_bookings b where b.user_id=v.pilot_id and b.until>tim.prep and b.kind='vol')
    and not exists(select 1 from public.lat_assignments z where z.pilot_id=v.pilot_id and z.state='planned' and z.occupied_until>tim.prep-interval '12 hours' and z.occupied_from<tim.dep+make_interval(mins=>(case when r.aircraft_type=f.aircraft_type then f.block_min else r.block_min end)+750))
    and (case when pilots ? (v.pilot_id::text) then
      case when pilots->(v.pilot_id::text)->>'date'=d::text then
       (pilots->(v.pilot_id::text)->>'slot')::bigint=v.id and pilots->(v.pilot_id::text)->>'reg'=s.key and pilots->(v.pilot_id::text)->>'loc'=f.dep_airport
       and (pilots->(v.pilot_id::text)->>'ready')::timestamptz<=tim.prep and (pilots->(v.pilot_id::text)->>'legs')::int<4 and r.aircraft_type not in ('A359','B77W')
       and (pilots->(v.pilot_id::text)->>'block')::int+(case when r.aircraft_type=f.aircraft_type then f.block_min else r.block_min end)<=480
       and tim.dep+make_interval(mins=>(case when r.aircraft_type=f.aircraft_type then f.block_min else r.block_min end)+30)<=(pilots->(v.pilot_id::text)->>'duty_start')::timestamptz+interval '12 hours'
      else pilots->(v.pilot_id::text)->>'loc'=f.dep_airport and v.departure=f.dep_airport and (pilots->(v.pilot_id::text)->>'released')::timestamptz+make_interval(hours=>case when pilots->(v.pilot_id::text)->>'type' in ('A359','B77W') or (pilots->(v.pilot_id::text)->>'block')::int>480 then 14 else 12 end)<=tim.prep end
    else v.departure=f.dep_airport end)
    and (case when r.aircraft_type=f.aircraft_type then f.block_min else r.block_min end)<=case when r.aircraft_type in ('A359','B77W') then 720 else 480 end
    and not exists(select 1 from jsonb_each(pilots) p where p.key<>v.pilot_id::text and p.value->>'date'=d::text and p.value->>'return_flight'=f.number)
    and (coalesce(pilots->(v.pilot_id::text)->>'date','')<>d::text or pilots->(v.pilot_id::text)->>'return_flight' is null or pilots->(v.pilot_id::text)->>'return_flight'=f.number)
    and (coalesce(pilots->(v.pilot_id::text)->>'date','')=d::text or pair.back is not null or cfg.max_legs<2 or public.lat_roster_pair(d,f.dep_airport,r.aircraft_type,tim.dep+interval '1 minute',v.ends_at,least(480,cfg.max_block),cfg.min_turn,(s.value->>'condition')::numeric,(s.value->>'since')::int,reserved.excluded,null) is null)
   order by coalesce(pilots->(v.pilot_id::text)->>'date'=d::text,false) desc,
    (pair.back is not null or r.aircraft_type in ('A359','B77W')) desc,
    history.duties,
    (case when history.last_duty is not null and history.last_route=history.last_duty then 1 else 0 end
       + case when history.last_duty is not null and history.last_model=history.last_duty then 1 else 0 end),
    history.route_count+history.model_count,history.route_count,history.model_count,
    tim.dep,(r.aircraft_type=f.aircraft_type) desc,f.number,s.key,v.starts_at,v.id limit 1;
   if not found then exit;end if;
   dep:=ac.dep;prep:=ac.prep;
   block:=ac.minutes;arr:=dep+make_interval(mins=>block);turn:=greatest(cfg.min_turn,ac.turn,30+10*ceil(block/60.0)::int,case when ac.st->>'type' in ('A359','B77W') then 120 else 45 end);finish:=arr+make_interval(mins=>turn);release_at:=arr+interval '30 minutes';
   cs:=ac.cstate;crew_key:=ac.pilot_id::text;ac_key:=ac.reg;
   if cs->>'date'=d::text then duty_start:=(cs->>'duty_start')::timestamptz;block_total:=(cs->>'block')::int;leg_count:=(cs->>'legs')::int;else duty_start:=prep;block_total:=0;leg_count:=0;end if;
   out_rows:=out_rows||jsonb_build_array(jsonb_build_object('date',d,'flight',ac.number,'departure',ac.dep_airport,'arrival',ac.arr_airport,'type',ac.st->>'type','reg',ac.reg,'pilot',ac.matricule,'dep_at',dep,'arr_at',arr,'presentation',duty_start,'release_at',release_at,'leg',leg_count+1,'block_min',block,'anchor',ac.st->>'anchor','source_at',ac.source_at,'rule_at',ac.rule_at,'status','forecast'));
   fleet:=jsonb_set(fleet,array[ac_key],ac.st||jsonb_build_object('loc',ac.arr_airport,'ready',finish,'date',d,'legs',case when ac.st->>'date'=d::text then (ac.st->>'legs')::int+1 else 1 end,'block',case when ac.st->>'date'=d::text then (ac.st->>'block')::int+block else block end,'since',(ac.st->>'since')::int+block,'condition',(ac.st->>'condition')::numeric-greatest(1,ceil(block/60.0))));
   pilots:=jsonb_set(pilots,array[crew_key],jsonb_build_object('date',d,'slot',ac.slot,'reg',ac.reg,'type',ac.st->>'type','loc',ac.arr_airport,'ready',finish,'released',release_at,'duty_start',duty_start,'legs',leg_count+1,'block',block_total+block,'return_flight',ac.return_flight));
  end loop;
 end loop;
 -- Keep the public result chronological even when compatible services were selected
 -- in a different order. Preview and publish recompute exactly the same result.
 select coalesce(jsonb_agg(x.value order by x.value->>'dep_at',x.value->>'flight',x.value->>'reg',x.value->>'pilot'),'[]'::jsonb) into out_rows from jsonb_array_elements(out_rows) x;
 return jsonb_build_object('first',p_first,'last',p_last,'rows',out_rows,'mode','forecast');
end $$;
DO $$ BEGIN
 IF current_setting('lat.variete_guard')::jsonb IS DISTINCT FROM (jsonb_build_object('pilots',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.pilots x),'tracker_pilots',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.tracker_pilots x),'aircraft_state',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.aircraft_state x),'aircraft_log',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.aircraft_log x),'aircraft_bookings',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.aircraft_bookings x),'company_flights',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.company_flights x),'lat_assign_availability',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_assign_availability x),'lat_assign_qualifications',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_assign_qualifications x),'lat_assignments',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_assignments x),'lat_auto_settings',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_auto_settings x),'lat_auto_route_rules',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_auto_route_rules x),'lat_auto_days',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_auto_days x),'lat_auto_occurrences',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_auto_occurrences x),'lat_crew_rosters',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_crew_rosters x),'lat_late_dispatches',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_late_dispatches x),'lat_parked_confirmations',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_parked_confirmations x))) THEN RAISE EXCEPTION 'LAT_VARIETE_EXISTING_DATA_CHANGED'; END IF;
 IF EXISTS(SELECT 1 FROM unnest(ARRAY['public.lat_late_service_log(public.lat_assignments)','public.lat_late_service_position(public.lat_assignments,public.aircraft_state)','public.lat_late_service_idle(public.aircraft_state,public.lat_assignments)','public.lat_roster_origin(public.lat_assign_availability,text,text,date,timestamptz)']) f WHERE has_function_privilege('authenticated',f,'EXECUTE') OR has_function_privilege('anon',f,'EXECUTE')) THEN RAISE EXCEPTION 'LAT_VARIETE_HELPER_PRIVILEGE'; END IF;
 IF EXISTS(SELECT 1 FROM unnest(ARRAY['public.lat_late_preview(text,timestamptz)','public.lat_late_confirm(text,timestamptz,jsonb)','public.lat_roster_preview(date,date)','public.lat_roster_publish(date,date,jsonb)','public.lat_roster_read_direction()','public.lat_late_confirm_parked(text,text,timestamptz)']) f WHERE NOT has_function_privilege('authenticated',f,'EXECUTE') OR has_function_privilege('anon',f,'EXECUTE')) THEN RAISE EXCEPTION 'LAT_VARIETE_RPC_PRIVILEGE'; END IF;
 IF (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname IN ('lat_late_dispatches','lat_parked_confirmations','lat_crew_rosters') AND c.relrowsecurity)<>3 THEN RAISE EXCEPTION 'LAT_VARIETE_RLS'; END IF;
 IF NOT (SELECT enabled AND auto_assign_enabled FROM public.lat_auto_settings WHERE singleton) THEN RAISE EXCEPTION 'LAT_AUTO_DISABLED'; END IF;
END $$;
NOTIFY pgrst,'reload schema';
COMMIT;
SELECT 'LAT_VARIETE_ACTIVE_DONNEES_INCHANGEES' AS resultat, enabled AS programme, auto_assign_enabled AS affectations, 16 AS tables_controlees FROM public.lat_auto_settings WHERE singleton;
