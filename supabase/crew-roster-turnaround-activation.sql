-- LAT Tracker Test.26 | correctif escales du même service
-- Transaction complète : préserve les données ; conserver les règles d'exclusion.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='90s';
LOCK TABLE public.pilots,public.tracker_pilots,public.aircraft_state,public.aircraft_log,public.aircraft_bookings,public.company_flights,public.lat_assign_availability,public.lat_assign_qualifications,public.lat_assignments,public.lat_auto_settings,public.lat_auto_route_rules,public.lat_auto_days,public.lat_auto_occurrences,public.lat_crew_rosters,public.lat_late_dispatches,public.lat_parked_confirmations IN SHARE MODE NOWAIT;
SELECT set_config('lat.escale_guard',(jsonb_build_object('pilots',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.pilots x),'tracker_pilots',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.tracker_pilots x),'aircraft_state',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.aircraft_state x),'aircraft_log',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.aircraft_log x),'aircraft_bookings',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.aircraft_bookings x),'company_flights',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.company_flights x),'lat_assign_availability',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_assign_availability x),'lat_assign_qualifications',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_assign_qualifications x),'lat_assignments',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_assignments x),'lat_auto_settings',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_auto_settings x),'lat_auto_route_rules',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_auto_route_rules x),'lat_auto_days',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_auto_days x),'lat_auto_occurrences',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_auto_occurrences x),'lat_crew_rosters',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_crew_rosters x),'lat_late_dispatches',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_late_dispatches x),'lat_parked_confirmations',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_parked_confirmations x)))::text,true);
DO $$ BEGIN
 IF position('history.route_count' in pg_get_functiondef('public.lat_roster_preview(date,date)'::regprocedure))=0 THEN RAISE EXCEPTION 'LAT_VERSION_VARIETE_REQUISE';END IF;
 IF to_regprocedure('public.lat_late_service_position(public.lat_assignments,public.aircraft_state)') IS NULL THEN RAISE EXCEPTION 'LAT_TEST26_REQUIS';END IF;
END $$;

-- The two exclusion constraints remain untouched. Permit a shortened start only
-- after a validated same-aircraft, same-pilot preceding published sector.
DO $$ DECLARE c record; n int; BEGIN
 IF NOT EXISTS(select 1 from pg_constraint where conrelid='public.lat_auto_occurrences'::regclass and conname='lat_occurrence_service_window') then
   select count(*) into n from pg_constraint where conrelid='public.lat_auto_occurrences'::regclass and contype='c' and pg_get_constraintdef(oid) like '%occupied_from%' and pg_get_constraintdef(oid) like '%occupied_until%';
   IF n<>1 THEN RAISE EXCEPTION 'LAT_OCCURRENCE_SCHEMA_INATTENDU'; END IF;
   FOR c IN select conname from pg_constraint where conrelid='public.lat_auto_occurrences'::regclass and contype='c' and pg_get_constraintdef(oid) like '%occupied_from%' and pg_get_constraintdef(oid) like '%occupied_until%' LOOP
    EXECUTE format('ALTER TABLE public.lat_auto_occurrences DROP CONSTRAINT %I',c.conname);
   END LOOP;
   ALTER TABLE public.lat_auto_occurrences ADD CONSTRAINT lat_occurrence_service_window CHECK (
     isfinite(dep_at) AND isfinite(arr_at) AND (dep_at at time zone 'UTC')::date=departure_date
     AND arr_at=dep_at+make_interval(mins=>block_min)
     AND occupied_from BETWEEN dep_at-interval '45 minutes' AND dep_at
     AND (rotation_order>1 OR occupied_from=dep_at-interval '45 minutes')
     AND occupied_until=arr_at+make_interval(mins=>turn_min));
 END IF;
 IF NOT EXISTS(select 1 from pg_constraint where conrelid='public.lat_assignments'::regclass and conname='lat_assignment_service_window') then
   select count(*) into n from pg_constraint where conrelid='public.lat_assignments'::regclass and contype='c' and pg_get_constraintdef(oid) like '%occupied_from%' and pg_get_constraintdef(oid) like '%occupied_until%';
   IF n<>1 THEN RAISE EXCEPTION 'LAT_ASSIGNMENT_SCHEMA_INATTENDU'; END IF;
   FOR c IN select conname from pg_constraint where conrelid='public.lat_assignments'::regclass and contype='c' and pg_get_constraintdef(oid) like '%occupied_from%' and pg_get_constraintdef(oid) like '%occupied_until%' LOOP
    EXECUTE format('ALTER TABLE public.lat_assignments DROP CONSTRAINT %I',c.conname);
   END LOOP;
   ALTER TABLE public.lat_assignments ADD CONSTRAINT lat_assignment_service_window CHECK (
     isfinite(dep_at) AND isfinite(arr_at) AND isfinite(occupied_from) AND isfinite(occupied_until)
     AND (dep_at at time zone 'UTC')::date=departure_date AND arr_at>dep_at
     AND occupied_from<=dep_at AND occupied_until>=arr_at+interval '45 minutes');
 END IF;
END $$;
CREATE OR REPLACE FUNCTION public.lat_occurrence_service_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE prev public.lat_auto_occurrences; r jsonb; pr jsonb;
BEGIN
 IF new.occupied_from<=new.dep_at-interval '45 minutes' THEN RETURN new; END IF;
 SELECT * INTO prev FROM public.lat_auto_occurrences a
 WHERE a.departure_date=new.departure_date AND a.reg=new.reg AND a.rotation_order=new.rotation_order-1;
 IF NOT FOUND OR prev.arrival<>new.departure OR prev.occupied_until>new.dep_at
   OR new.occupied_from<>greatest(new.dep_at-interval '45 minutes',prev.occupied_until)
   OR NOT public.lat_auto_source_valid(prev)
 THEN RAISE EXCEPTION 'LAT_ESCALE_NON_CONFIRMEE' USING ERRCODE='23514'; END IF;
 r:=public.lat_roster_row(new.departure_date,new.flight_number);
 pr:=public.lat_roster_row(prev.departure_date,prev.flight_number);
 IF r IS NULL OR pr IS NULL OR r->>'reg' IS DISTINCT FROM new.reg OR pr->>'reg' IS DISTINCT FROM new.reg
   OR r->>'pilot' IS NULL OR pr->>'pilot' IS NULL OR r->>'pilot' IS DISTINCT FROM pr->>'pilot'
   OR r->>'leg' IS NULL OR pr->>'leg' IS NULL OR (r->>'leg')::int IS DISTINCT FROM (pr->>'leg')::int+1
 THEN RAISE EXCEPTION 'LAT_CONTINUATION_ROSTER_NON_CONFIRMEE' USING ERRCODE='23514'; END IF;
 RETURN new;
END $$;
REVOKE ALL ON FUNCTION public.lat_occurrence_service_guard() FROM public,anon,authenticated;
DROP TRIGGER IF EXISTS lat_occurrence_service_guard ON public.lat_auto_occurrences;
CREATE TRIGGER lat_occurrence_service_guard BEFORE INSERT OR UPDATE ON public.lat_auto_occurrences
 FOR EACH ROW EXECUTE FUNCTION public.lat_occurrence_service_guard();

create or replace function public.lat_roster_pair(p_day date,p_base text,p_model text,p_earliest timestamptz,p_slot_end timestamptz,p_max_block integer,p_min_turn integer,p_condition numeric,p_since integer,p_excluded text[],p_first_flight text default null)
returns text language sql stable security definer set search_path='' as $$
 select back.number
 from public.company_flights go
 join public.lat_auto_route_rules gr on gr.departure=go.dep_airport and gr.arrival=go.arr_airport and gr.aircraft_type=p_model and gr.active
 join public.company_flights back on back.dep_airport=go.arr_airport and back.arr_airport=go.dep_airport and back.active and back.number<>go.number
 join public.lat_auto_route_rules br on br.departure=back.dep_airport and br.arrival=back.arr_airport and br.aircraft_type=p_model and br.active
 cross join lateral (select (p_day+go.dep_utc::time) at time zone 'UTC' as gd,(p_day+back.dep_utc::time) at time zone 'UTC' as bd,
 case when go.aircraft_type=p_model then go.block_min else gr.block_min end as gb,case when back.aircraft_type=p_model then back.block_min else br.block_min end as bb) t
 where p_model not in ('A359','B77W') and go.active and go.dep_airport=p_base and (p_first_flight is null or go.number=p_first_flight)
 and extract(isodow from p_day)::smallint=any(go.days) and extract(isodow from p_day)::smallint=any(back.days)
 and not(go.number=any(p_excluded) or back.number=any(p_excluded))
 and not exists(select 1 from public.company_flights x where x.active and extract(isodow from p_day)::smallint=any(x.days) and ((x.number<>go.number and regexp_replace(x.number,'^LAT0+','LAT')=regexp_replace(go.number,'^LAT0+','LAT')) or (x.number<>back.number and regexp_replace(x.number,'^LAT0+','LAT')=regexp_replace(back.number,'^LAT0+','LAT'))))
 and t.gb>=20 and t.bb>=20 and t.gb+t.bb<=p_max_block
 and p_since+t.gb+t.bb<9000 and p_condition-greatest(1,ceil(t.gb/60.0))-greatest(1,ceil(t.bb/60.0))>=60
 and t.gd>=p_earliest and t.bd>=t.gd+make_interval(mins=>t.gb+greatest(p_min_turn,gr.turn_min,30+10*round(t.gb/60.0)::int,45))
 and t.bd+make_interval(mins=>t.bb+greatest(p_min_turn,br.turn_min,30+10*round(t.bb/60.0)::int,45))<=p_slot_end
 and t.bd+make_interval(mins=>t.bb+30)<=t.gd-interval '45 minutes'+interval '12 hours'
 order by t.gd,t.bd,go.number,back.number limit 1
$$;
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
    and s.value->>'loc'=f.dep_airport and (s.value->>'ready')::timestamptz<=case when pilots->(v.pilot_id::text)->>'date'=d::text and pilots->(v.pilot_id::text)->>'reg'=s.key then tim.dep else tim.prep end
    and (r.aircraft_type=f.aircraft_type or r.block_min is not null)
    and (s.value->>'since')::int+(case when r.aircraft_type=f.aircraft_type then f.block_min else r.block_min end)<9000
    and (s.value->>'condition')::numeric-greatest(1,ceil((case when r.aircraft_type=f.aircraft_type then f.block_min else r.block_min end)/60.0))>=60
    and (case when s.value->>'date'=d::text then (s.value->>'legs')::int else 0 end)<cfg.max_legs
    and (case when s.value->>'date'=d::text then (s.value->>'block')::int else 0 end)+(case when r.aircraft_type=f.aircraft_type then f.block_min else r.block_min end)<=cfg.max_block
    and public.lat_assign_actor(v.pilot_id) and v.starts_at<=tim.prep and v.ends_at>=tim.dep+make_interval(mins=>(case when r.aircraft_type=f.aircraft_type then f.block_min else r.block_min end)+greatest(cfg.min_turn,r.turn_min,30+10*round((case when r.aircraft_type=f.aircraft_type then f.block_min else r.block_min end)/60.0)::int,case when r.aircraft_type in ('A359','B77W') then 120 else 45 end))
    and not exists(select 1 from public.aircraft_bookings b where b.user_id=v.pilot_id and b.until>tim.prep and b.kind='vol')
    and not exists(select 1 from public.lat_assignments z where z.pilot_id=v.pilot_id and z.state='planned' and z.occupied_until>tim.prep-interval '12 hours' and z.occupied_from<tim.dep+make_interval(mins=>(case when r.aircraft_type=f.aircraft_type then f.block_min else r.block_min end)+750))
    and (case when pilots ? (v.pilot_id::text) then
      case when pilots->(v.pilot_id::text)->>'date'=d::text then
       (pilots->(v.pilot_id::text)->>'slot')::bigint=v.id and pilots->(v.pilot_id::text)->>'reg'=s.key and pilots->(v.pilot_id::text)->>'loc'=f.dep_airport
       and (pilots->(v.pilot_id::text)->>'ready')::timestamptz<=tim.dep and (pilots->(v.pilot_id::text)->>'legs')::int<4 and r.aircraft_type not in ('A359','B77W')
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
   block:=ac.minutes;arr:=dep+make_interval(mins=>block);turn:=greatest(cfg.min_turn,ac.turn,30+10*round(block/60.0)::int,case when ac.st->>'type' in ('A359','B77W') then 120 else 45 end);finish:=arr+make_interval(mins=>turn);release_at:=arr+interval '30 minutes';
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
create or replace function public.lat_auto_preview(p_day date) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
 cfg public.lat_auto_settings; existing public.lat_auto_days; v_today date:=(now() at time zone 'UTC')::date;
 f record; ac record; v_states jsonb:='{}'; v_rows jsonb:='[]'; v_row jsonb;
 v_dep timestamptz; v_arr timestamptz; v_begin timestamptz; v_end timestamptz; v_block integer;v_turn integer;
 v_ready integer:=0; v_selected integer:=0; v_source integer:=0; v_limits jsonb; v_roster jsonb; v_roster_day boolean:=false;
begin
 if not public.lat_assign_direction() then raise exception 'DIRECTION_SEULEMENT' using errcode='42501';end if;
 if p_day is null or p_day<v_today or p_day>v_today+1 then raise exception 'DATE_UTC_INVALIDE' using errcode='22023';end if;
 select * into cfg from public.lat_auto_settings where singleton;
 v_limits:=jsonb_build_object('max_legs',cfg.max_legs,'max_block',cfg.max_block,'min_turn',cfg.min_turn,'updated_at',cfg.updated_at);
 select * into existing from public.lat_auto_days where departure_date=p_day;
 if found then
  return jsonb_build_object('date',p_day,'status','official','limits',existing.settings_snapshot,'rows',public.lat_auto_program(p_day)->'rows',
   'ready_aircraft',existing.ready_aircraft,'selected_count',existing.selected_count,'source_count',existing.source_count);
 end if;
 if exists(select 1 from public.lat_assignments a where a.departure_date=p_day and a.state='planned') then
  return jsonb_build_object('date',p_day,'status','blocked','reason','AFFECTATIONS_EXISTANTES_A_REVOIR','limits',v_limits,'rows','[]'::jsonb,'ready_aircraft',0,'selected_count',0,'source_count',0);
 end if;
 select exists(select 1 from public.lat_crew_rosters rr cross join lateral jsonb_array_elements(rr.rows) rrrow where rrrow.value->>'date'=p_day::text) into v_roster_day;
 select count(*) into v_source from public.company_flights where active and extract(isodow from p_day)::smallint=any(days);
 if v_source>1000 then raise exception 'PROGRAMME_TROP_VOLUMINEUX' using errcode='22023';end if;
 -- Start only from current, recorded, free aircraft. Unknown or old states never become capacity.
 for ac in select s.* from public.aircraft_state s where s.active and s.type in ('A319','A320','A321','A359','B738','B38M','B77W')
   and s.condition>=60 and s.since_check>=0 and s.since_check<9000 and s.pending_maint=0 and not s.pending_hard
   and s.location ~ '^[A-Z0-9]{4}$' and s.updated_at between now()-interval '24 hours' and now()+interval '15 seconds'
   and not exists(select 1 from public.aircraft_bookings b where b.reg=s.reg and b.until>now())
   and not exists(select 1 from public.lat_assignments a where a.reg=s.reg and a.state='planned' and (a.occupied_until>now() or a.arr_at>=s.updated_at))
   and not exists(select 1 from public.lat_auto_occurrences a where a.reg=s.reg and (a.occupied_until>now() or a.arr_at>=s.updated_at))
 order by s.reg loop
  v_ready:=v_ready+1;
  v_states:=v_states||jsonb_build_object(ac.reg,jsonb_build_object('type',ac.type,'location',ac.location,'initial_location',ac.location,'state_at',ac.updated_at,'ready_at',now(),'legs',0,'block',0,'since',ac.since_check,'condition',ac.condition));
 end loop;
 for f in select * from public.company_flights where active and extract(isodow from p_day)::smallint=any(days) order by dep_utc,number loop
  v_roster:=public.lat_roster_row(p_day,f.number);
  v_dep:=(p_day+f.dep_utc::time) at time zone 'UTC';v_begin:=v_dep-interval '45 minutes';
  v_row:=jsonb_build_object('flight',f.number,'date',p_day,'departure',f.dep_airport,'arrival',f.arr_airport,'type',f.aircraft_type,'source_type',f.aircraft_type,
   'block_min',f.block_min,'dep_at',v_dep,'arr_at',v_dep+make_interval(mins=>f.block_min),'source_at',f.updated_at);
  if exists(select 1 from public.company_flights f2 where f2.active and f2.number<>f.number and extract(isodow from p_day)::smallint=any(f2.days)
     and regexp_replace(f2.number,'^LAT0+','LAT')=regexp_replace(f.number,'^LAT0+','LAT')) then
    v_row:=v_row||jsonb_build_object('status','unassigned','reason','PROGRAMME_AMBIGU');
  elsif v_roster_day and (v_roster is null or (v_roster->>'source_at')::timestamptz<>f.updated_at) then v_row:=v_row||jsonb_build_object('status','unassigned','reason','HORS_ROSTER_PUBLIE');
  elsif v_begin<=now() then v_row:=v_row||jsonb_build_object('status','unassigned','reason','CRENEAU_DEJA_COMMENCE');
  elsif not exists(select 1 from public.lat_auto_route_rules r where r.departure=f.dep_airport and r.arrival=f.arr_airport and r.active and (r.aircraft_type=f.aircraft_type or r.block_min is not null)) then
    v_row:=v_row||jsonb_build_object('status','unassigned','reason','REGLE_MODELE_NON_VALIDEE');
  else
    select s.key reg,s.value st,r.updated_at rule_at,r.turn_min,
      case when r.aircraft_type=f.aircraft_type then f.block_min else r.block_min end block_min
    into ac from jsonb_each(v_states) s join public.lat_auto_route_rules r
      on r.departure=f.dep_airport and r.arrival=f.arr_airport and r.aircraft_type=s.value->>'type' and r.active
    where s.value->>'location'=f.dep_airport and (s.value->>'ready_at')::timestamptz<=case when v_roster_day and (v_roster->>'leg')::int>1
      and s.value->>'last_pilot'=v_roster->>'pilot' and (s.value->>'last_leg')::int=(v_roster->>'leg')::int-1
      then v_dep else v_begin end
      and (not v_roster_day or coalesce((v_roster->>'leg')::int,1)=1 or
        (s.value->>'last_pilot'=v_roster->>'pilot' and (s.value->>'last_leg')::int=(v_roster->>'leg')::int-1))
      and (not v_roster_day or (s.key=v_roster->>'reg' and r.aircraft_type=v_roster->>'type' and r.updated_at=(v_roster->>'rule_at')::timestamptz and (case when r.aircraft_type=f.aircraft_type then f.block_min else r.block_min end)=(v_roster->>'block_min')::int))
      and (s.value->>'legs')::int<cfg.max_legs
      and (r.aircraft_type=f.aircraft_type or r.block_min is not null)
      and (s.value->>'block')::int+(case when r.aircraft_type=f.aircraft_type then f.block_min else r.block_min end)<=cfg.max_block
      and (s.value->>'since')::int+(case when r.aircraft_type=f.aircraft_type then f.block_min else r.block_min end)<9000
      and (s.value->>'condition')::numeric-greatest(1,ceil((case when r.aircraft_type=f.aircraft_type then f.block_min else r.block_min end)/60.0))>=60
    order by (r.aircraft_type=f.aircraft_type) desc,(s.value->>'legs')::int,s.key limit 1;
    if not found then v_row:=v_row||jsonb_build_object('status','unassigned','reason','CAPACITE_NON_CONFIRMEE');
    else
      if v_roster_day and (v_roster->>'leg')::int>1 then
        v_begin:=greatest(v_begin,(ac.st->>'ready_at')::timestamptz);
      end if;
      v_block:=ac.block_min;v_arr:=v_dep+make_interval(mins=>v_block);
      v_turn:=greatest(cfg.min_turn,ac.turn_min,30+10*(case when v_roster_day then round(v_block/60.0) else ceil(v_block/60.0) end)::int,case when ac.st->>'type' in ('A359','B77W') then 120 else 45 end);
      v_end:=v_arr+make_interval(mins=>v_turn);
      v_selected:=v_selected+1;
      v_row:=v_row||jsonb_build_object('status','candidate','type',ac.st->>'type','reg',ac.reg,'block_min',v_block,'arr_at',v_arr,'turn_min',v_turn,
       'occupied_from',v_begin,'occupied_until',v_end,'rule_at',ac.rule_at,'initial_location',ac.st->>'initial_location','state_at',ac.st->>'state_at',
       'rotation_order',(ac.st->>'legs')::int+1);
      -- Projected state only, in this local JSON; never UPDATE aircraft_state.
      v_states:=jsonb_set(v_states,array[ac.reg],ac.st||jsonb_build_object('location',f.arr_airport,'ready_at',v_end,'last_pilot',v_roster->>'pilot','last_leg',v_roster->>'leg','legs',(ac.st->>'legs')::int+1,
        'block',(ac.st->>'block')::int+v_block,'since',(ac.st->>'since')::int+v_block,'condition',(ac.st->>'condition')::numeric-greatest(1,ceil(v_block/60.0))));
    end if;
  end if;
  v_rows:=v_rows||jsonb_build_array(v_row);
 end loop;
 return jsonb_build_object('date',p_day,'status','preview','limits',v_limits,'enabled',cfg.enabled,'rows',v_rows,'ready_aircraft',v_ready,
 'selected_count',v_selected,'source_count',v_source,'policy','approved_routes_only_capacity_recorded_initial_position_planned_rotations');
end $$;
create or replace function public.lat_auto_assignment_guard() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.state<>'planned' then return new;end if;
 if exists(select 1 from public.lat_auto_days d where d.departure_date=new.departure_date)
  or (select enabled from public.lat_auto_settings where singleton) then
  if not exists(select 1 from public.lat_auto_occurrences a where a.departure_date=new.departure_date and a.flight_number=new.flight_number
   and a.aircraft_type=new.aircraft_type and a.reg=new.reg and a.departure=new.departure and a.arrival=new.arrival
   and a.dep_at=new.dep_at and a.arr_at=new.arr_at and new.occupied_from=a.occupied_from and new.occupied_until>=a.occupied_until and public.lat_auto_source_valid(a)) then
   raise exception 'OCCURRENCE_AUTO_NON_CONFIRMEE' using errcode='23514';end if;
 elsif new.occupied_from>new.dep_at-interval '45 minutes' then
   raise exception 'PREPARATION_INITIALE_INCOMPLETE' using errcode='23514';
 end if;
 if new.occupied_from>new.dep_at-interval '45 minutes' and not exists(
   select 1 from public.lat_assignments prev join public.aircraft_state s on s.reg=prev.reg
   where prev.reg=new.reg and prev.pilot_id=new.pilot_id and prev.availability_id=new.availability_id
     and public.lat_roster_completed_predecessor(prev,s,new.departure_date,new.flight_number)
 ) then raise exception 'LAT_CONTINUATION_REELLE_NON_CONFIRMEE' using errcode='23514';end if;
 return new;
end $$;
drop trigger if exists lat_auto_assignment_guard on public.lat_assignments;
create trigger lat_auto_assignment_guard before insert or update on public.lat_assignments for each row execute function public.lat_auto_assignment_guard();
-- .19 assignment RPCs now consult the same dated official programme. No pilot opt-in or qualification behavior changes.
CREATE OR REPLACE FUNCTION public.lat_roster_completed_predecessor(p public.lat_assignments,s public.aircraft_state,p_day date,p_flight text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT p.state='planned' AND p.departure_date=p_day AND public.lat_late_service_position(p,s)
 AND EXISTS (
  SELECT 1 FROM public.lat_auto_occurrences prev JOIN public.lat_auto_occurrences nxt
  ON nxt.departure_date=prev.departure_date AND nxt.reg=prev.reg AND nxt.rotation_order=prev.rotation_order+1
  WHERE prev.departure_date=p_day AND prev.flight_number=p.flight_number
    AND prev.reg=p.reg AND prev.arrival=nxt.departure AND nxt.flight_number=p_flight
    AND nxt.occupied_from>nxt.dep_at-interval '45 minutes'
    AND prev.occupied_until<=nxt.occupied_from
    AND public.lat_auto_source_valid(prev) AND public.lat_auto_source_valid(nxt)
    AND (public.lat_roster_row(p_day,prev.flight_number)->>'pilot')=public.lat_assign_matricule(p.pilot_id)
    AND (public.lat_roster_row(p_day,nxt.flight_number)->>'pilot')=public.lat_assign_matricule(p.pilot_id)
 )
$$;
REVOKE ALL ON FUNCTION public.lat_roster_completed_predecessor(public.lat_assignments,public.aircraft_state,date,text) FROM public,anon,authenticated;

create or replace function public.lat_roster_origin(v public.lat_assign_availability,p_reg text,p_dep text,p_day date,p_prep timestamptz) returns boolean
language sql stable security definer set search_path='' as $$
 select v.departure=p_dep or exists(select 1 from public.lat_assignments prev
  join public.aircraft_state s on s.reg=prev.reg
  where prev.pilot_id=v.pilot_id and prev.availability_id=v.id and prev.reg=p_reg and prev.departure_date=p_day and prev.state='planned'
   and prev.arrival=p_dep and prev.occupied_until<=p_prep and (prev.occupied_until<=now() or (
        public.lat_late_service_position(prev,s) and exists(select 1 from public.lat_auto_occurrences nxt
         where nxt.departure_date=p_day and nxt.reg=p_reg and nxt.departure=p_dep and nxt.occupied_from=p_prep
         and public.lat_roster_completed_predecessor(prev,s,p_day,nxt.flight_number))))
   and s.location=p_dep and s.updated_at<=now()+interval '15 seconds' and (s.updated_at>prev.arr_at or public.lat_late_service_position(prev,s)))
$$;
create or replace function public.lat_assign_preview(p_day date) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
 f record; old_plan public.lat_assignments; ac record; crew record;
 v_today date:=(now() at time zone 'UTC')::date;
 v_depart timestamptz; v_arrive timestamptz; v_begin timestamptz; v_end timestamptz; v_turn integer;
 v_rows jsonb:='[]'; v_row jsonb; used_regs text[]:='{}'; used_pilots uuid[]:='{}'; v_roster jsonb; v_official public.lat_auto_occurrences; v_short boolean; 
begin
 if not public.lat_assign_direction() then raise exception 'DIRECTION_SEULEMENT' using errcode='42501';end if;
 if p_day is null or p_day<v_today or p_day>v_today+1 then raise exception 'DATE_UTC_INVALIDE' using errcode='22023';end if;
 if (select count(*) from public.lat_auto_effective_rows(p_day))>1000 then
    raise exception 'PROGRAMME_TROP_VOLUMINEUX' using errcode='22023';end if;
 for f in select * from public.lat_auto_effective_rows(p_day) order by dep_utc,number loop
  v_roster:=public.lat_roster_row(p_day,f.number);
  v_depart:=(p_day+f.dep_utc::time) at time zone 'UTC';v_arrive:=v_depart+make_interval(mins=>f.block_min);
  v_turn:=greatest(coalesce(f.turn_min,45),30+10*ceil(f.block_min/60.0)::integer,case when f.aircraft_type in ('A359','B77W') then 120 else 45 end);
  v_begin:=v_depart-interval '45 minutes';v_end:=v_arrive+make_interval(mins=>v_turn);
  select * into v_official from public.lat_auto_occurrences o where o.departure_date=p_day and o.flight_number=f.number;
  v_short:=found and v_official.occupied_from>v_official.dep_at-interval '45 minutes';
  if found then v_begin:=v_official.occupied_from;v_end:=v_official.occupied_until;end if;
  v_row:=jsonb_build_object('flight',f.number,'date',p_day,'departure',f.dep_airport,'arrival',f.arr_airport,'type',f.aircraft_type,'dep_at',v_depart,'arr_at',v_arrive,'occupied_from',v_begin,'occupied_until',v_end,'programme_at',f.updated_at);
  select * into old_plan from public.lat_assignments a where a.flight_number=f.number and a.departure_date=p_day and a.state='planned';
  if found then
    v_row:=v_row||jsonb_build_object('status','planned','reg',old_plan.reg,'pilot',public.lat_assign_matricule(old_plan.pilot_id),'review',public.lat_assign_review(old_plan),
      'planned_dep_at',old_plan.dep_at,'planned_arr_at',old_plan.arr_at,'planned_departure',old_plan.departure,'planned_arrival',old_plan.arrival);
  elsif not f.source_valid then
    v_row:=v_row||jsonb_build_object('status','unassigned','reason','PROGRAMME_AUTO_A_REVOIR');
  elsif exists(select 1 from public.lat_auto_effective_rows(p_day) f2 where f2.number<>f.number
     and regexp_replace(f2.number,'^LAT0+','LAT')=regexp_replace(f.number,'^LAT0+','LAT')) then
    v_row:=v_row||jsonb_build_object('status','unassigned','reason','PROGRAMME_AMBIGU');
  elsif (case when v_short then v_depart else v_begin end)<=now() then
    v_row:=v_row||jsonb_build_object('status','unassigned','reason','CRENEAU_DEJA_COMMENCE');
  else
    select s.reg,s.updated_at into ac from public.aircraft_state s
    where s.active and s.type=f.aircraft_type and s.location=f.dep_airport and s.condition>=60
     and (f.planned_reg is null or s.reg=f.planned_reg)
     and s.since_check>=0 and s.since_check+f.block_min<9000 and s.pending_maint=0 and not s.pending_hard
     and s.updated_at between now()-interval '24 hours' and now()+interval '15 seconds'
     and not(s.reg=any(used_regs))
     and not exists(select 1 from public.aircraft_bookings b where b.reg=s.reg and b.until>now()
       and not(v_short and b.kind='maintenance' and b.until<=v_depart
         and exists(select 1 from public.lat_assignments pa where pa.reg=s.reg and pa.pilot_id=b.user_id
         and public.lat_roster_completed_predecessor(pa,s,p_day,f.number))))
     and (not v_short or exists(select 1 from public.lat_assignments pa where pa.reg=s.reg and public.lat_roster_completed_predecessor(pa,s,p_day,f.number)))
     and not exists(select 1 from public.lat_assignments a where a.reg=s.reg and a.state='planned'
       and (a.occupied_until>now() or a.arr_at>=s.updated_at)
       and not(v_short and public.lat_roster_completed_predecessor(a,s,p_day,f.number)))
    order by s.reg limit 1;
    if not found then
      v_row:=v_row||jsonb_build_object('status','unassigned','reason','AVION_NON_CONFIRME');
    else
      select v.id,v.pilot_id,q.validated_at,public.lat_assign_matricule(v.pilot_id) as matricule into crew
      from public.lat_assign_availability v join public.lat_assign_qualifications q on q.pilot_id=v.pilot_id and q.aircraft_type=f.aircraft_type
      join public.tracker_pilots t on t.pilot_id=v.pilot_id
      where v.active and q.active and public.lat_assign_actor(v.pilot_id)
        and public.lat_roster_origin(v,ac.reg,f.dep_airport,p_day,v_begin) and v.starts_at<=v_begin
        and (v_roster is null or (public.lat_assign_matricule(v.pilot_id)=v_roster->>'pilot' and ac.reg=v_roster->>'reg')) and v.ends_at>=v_end
        and not(v.pilot_id=any(used_pilots))
        and not exists(select 1 from public.aircraft_bookings b where b.user_id=v.pilot_id and b.until>now() and b.kind='vol')
        and (not v_short or exists(select 1 from public.lat_assignments pa join public.aircraft_state ps on ps.reg=pa.reg
        where pa.pilot_id=v.pilot_id and pa.availability_id=v.id and pa.reg=ac.reg and public.lat_roster_completed_predecessor(pa,ps,p_day,f.number)))
        and not exists(select 1 from public.lat_assignments a where a.pilot_id=v.pilot_id and a.state='planned' and a.occupied_until>now()
          and not(v_short and a.availability_id=v.id and a.reg=ac.reg and exists(select 1 from public.aircraft_state ps where ps.reg=a.reg and public.lat_roster_completed_predecessor(a,ps,p_day,f.number))))
      order by t.number,v.starts_at,v.id limit 1;
      if not found then v_row:=v_row||jsonb_build_object('status','unassigned','reason','PILOTE_NON_CONFIRME');
      else
        used_regs:=array_append(used_regs,ac.reg);used_pilots:=array_append(used_pilots,crew.pilot_id);
        v_row:=v_row||jsonb_build_object('status','candidate','reg',ac.reg,'pilot',crew.matricule,
          'availability_id',crew.id,'state_at',ac.updated_at,'qualification_at',crew.validated_at);
      end if;
    end if;
  end if;
  v_rows:=v_rows||jsonb_build_array(v_row);
 end loop;
 return jsonb_build_object('date',p_day,'policy','position_enregistree_24h_sans_rotation_previsionnelle_v1','rows',v_rows);
end $$;
DO $$ BEGIN
 IF current_setting('lat.escale_guard')::jsonb IS DISTINCT FROM (jsonb_build_object('pilots',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.pilots x),'tracker_pilots',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.tracker_pilots x),'aircraft_state',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.aircraft_state x),'aircraft_log',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.aircraft_log x),'aircraft_bookings',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.aircraft_bookings x),'company_flights',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.company_flights x),'lat_assign_availability',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_assign_availability x),'lat_assign_qualifications',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_assign_qualifications x),'lat_assignments',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_assignments x),'lat_auto_settings',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_auto_settings x),'lat_auto_route_rules',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_auto_route_rules x),'lat_auto_days',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_auto_days x),'lat_auto_occurrences',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_auto_occurrences x),'lat_crew_rosters',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_crew_rosters x),'lat_late_dispatches',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_late_dispatches x),'lat_parked_confirmations',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_parked_confirmations x))) THEN RAISE EXCEPTION 'LAT_ESCALE_EXISTING_DATA_CHANGED'; END IF;
 IF EXISTS(SELECT 1 FROM unnest(ARRAY['public.lat_late_service_log(public.lat_assignments)','public.lat_late_service_position(public.lat_assignments,public.aircraft_state)','public.lat_late_service_idle(public.aircraft_state,public.lat_assignments)','public.lat_roster_origin(public.lat_assign_availability,text,text,date,timestamptz)','public.lat_roster_completed_predecessor(public.lat_assignments,public.aircraft_state,date,text)','public.lat_occurrence_service_guard()']) f WHERE has_function_privilege('authenticated',f,'EXECUTE') OR has_function_privilege('anon',f,'EXECUTE')) THEN RAISE EXCEPTION 'LAT_ESCALE_HELPER_PRIVILEGE'; END IF;
 IF EXISTS(SELECT 1 FROM unnest(ARRAY['public.lat_late_preview(text,timestamptz)','public.lat_late_confirm(text,timestamptz,jsonb)','public.lat_roster_preview(date,date)','public.lat_roster_publish(date,date,jsonb)','public.lat_roster_read_direction()','public.lat_late_confirm_parked(text,text,timestamptz)']) f WHERE NOT has_function_privilege('authenticated',f,'EXECUTE') OR has_function_privilege('anon',f,'EXECUTE')) THEN RAISE EXCEPTION 'LAT_ESCALE_RPC_PRIVILEGE'; END IF;
 IF (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname IN ('lat_late_dispatches','lat_parked_confirmations','lat_crew_rosters') AND c.relrowsecurity)<>3 THEN RAISE EXCEPTION 'LAT_ESCALE_RLS'; END IF;
 IF NOT (SELECT enabled AND auto_assign_enabled FROM public.lat_auto_settings WHERE singleton) THEN RAISE EXCEPTION 'LAT_AUTO_DISABLED'; END IF;
 IF (SELECT count(*) FROM pg_constraint WHERE contype='x' AND conrelid IN ('public.lat_auto_occurrences'::regclass,'public.lat_assignments'::regclass))<>3 THEN RAISE EXCEPTION 'LAT_EXCLUSIONS_MODIFIEES'; END IF;
 IF (SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal AND tgname IN ('lat_auto_assignment_guard','lat_occurrence_service_guard') AND tgenabled='O')<>2 THEN RAISE EXCEPTION 'LAT_GARDES_ESCALE_ABSENTES'; END IF;
END $$;
NOTIFY pgrst,'reload schema';
COMMIT;
SELECT 'LAT_ESCALE_ACTIVE_DONNEES_INCHANGEES' AS resultat, enabled AS programme, auto_assign_enabled AS affectations, 16 AS tables_controlees FROM public.lat_auto_settings WHERE singleton;
