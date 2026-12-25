begin;
-- LAT: optimisation des services prévisionnels 24 h, toutes qualifications actives.
-- Installation uniquement : ne change aucune donnée, affectation, réservation ni publication.
do $guard$
declare tab record; fp jsonb; fingerprints jsonb:='{}';
begin
 for tab in select c.oid,format('%I.%I',n.nspname,c.relname) fqname
 from pg_class c join pg_namespace n on n.oid=c.relnamespace
 where n.nspname='public' and c.relkind in('r','p') and c.relname in ('pilots','tracker_pilots','aircraft_state','aircraft_log','aircraft_bookings','company_flights','lat_assign_availability','lat_assign_qualifications','lat_assignments','lat_auto_settings','lat_auto_route_rules','lat_auto_days','lat_auto_occurrences','lat_crew_rosters','lat_late_dispatches','lat_parked_confirmations','lat_catalogue_archive_20261224','lat_catalogue_provenance_20261224','lat_assignment_declines','lat_programme_cancellations','lat_flex_days','lat_assignment_decline_reconsiderations') order by c.oid
 loop
  execute 'lock table '||tab.fqname||' in share mode nowait';
  execute format('select jsonb_build_array(count(*),md5(coalesce(string_agg(md5(to_jsonb(x)::text),'''' order by md5(to_jsonb(x)::text)),''''))) from %s x',tab.fqname) into fp;
  fingerprints:=fingerprints||jsonb_build_object(tab.fqname,fp);
 end loop;
 if (select count(*) from jsonb_object_keys(fingerprints))<>22 or to_regprocedure('public.lat_flex_rest_for(uuid,date)') is null or to_regprocedure('public.lat_service_reconsider_preview()') is null then raise exception 'LAT_TEST40_ET_DISPONIBILITE_24H_REQUIS';end if;
 perform set_config('lat.roster_opt_guard',fingerprints::text,true);
end $guard$;
do $versions$
declare p text:=pg_get_functiondef('public.lat_roster_preview(date,date)'::regprocedure);
begin
 if position('lat_roster_flex_windows(d)' in p)=0 or position('lat_catalogue_operates' in p)=0 then raise exception 'LAT_PLANNING_24H_REQUIS';end if;
end $versions$;
-- Search bounded continuations of a real, catalogued departure.
-- No shift in schedule, no invented routes, no operational rows.
create or replace function public.lat_roster_path_score(
 p_day date,p_type text,p_first text,p_arrival text,p_arrival_at timestamptz,p_ready_at timestamptz,
 p_duty_start timestamptz,p_slot_end timestamptz,p_total_block int,p_duty_legs int,
 p_ac_block int,p_ac_legs int,p_since int,p_condition numeric,p_maxlegs int,p_maxblock int,p_min_turn int,
 p_excluded text[],p_base text,p_pilot uuid,p_last date)
returns table(total_block int,legs int,release_at timestamptz,final_airport text,onward boolean,score int)
language sql stable security definer set search_path='' as $$
 with recursive paths as (
  select p_arrival airport,p_arrival_at arrived,p_ready_at ready,p_total_block block,p_duty_legs n,p_ac_block ac_block,p_ac_legs ac_n,p_since since,p_condition condition,
   array[regexp_replace(p_first,'^LAT0+','LAT')]::text[] used
  union all
  select f.arr_airport,f.arr_at,f.ready_at,w.block+f.minutes,w.n+1,w.ac_block+f.minutes,w.ac_n+1,w.since+f.minutes,w.condition-greatest(1,ceil(f.minutes/60.0)),w.used||regexp_replace(f.number,'^LAT0+','LAT')
  from paths w
  cross join lateral (
   select x.number,x.arr_airport,c.minutes,t.dep+make_interval(mins=>c.minutes) arr_at,
    t.dep+make_interval(mins=>c.minutes+greatest(p_min_turn,r.turn_min,30+10*ceil(c.minutes/60.0)::int,45)) ready_at
   from public.company_flights x join public.lat_auto_route_rules r on r.departure=x.dep_airport and r.arrival=x.arr_airport and r.aircraft_type=p_type and r.active
   cross join lateral (select case when x.aircraft_type=p_type then x.block_min else r.block_min end minutes) c
   cross join lateral (select (p_day+x.dep_utc::time) at time zone 'UTC' dep) t
   where w.n<4 and w.ac_n<p_maxlegs and p_type not in ('A359','B77W')
    and public.lat_catalogue_operates(x,p_day) and x.dep_airport=w.airport and x.arr_airport<>w.airport
    and not (regexp_replace(x.number,'^LAT0+','LAT')=any(w.used) or x.number=any(p_excluded))
    and not exists(select 1 from public.company_flights z where public.lat_catalogue_operates(z,p_day) and z.number<>x.number and regexp_replace(z.number,'^LAT0+','LAT')=regexp_replace(x.number,'^LAT0+','LAT'))
    and not exists(select 1 from unnest(p_excluded) e where regexp_replace(e,'^LAT0+','LAT')=regexp_replace(x.number,'^LAT0+','LAT'))
    and c.minutes>=20 and w.block+c.minutes<=480 and w.ac_block+c.minutes<=p_maxblock
    and w.since+c.minutes<9000 and w.condition-greatest(1,ceil(c.minutes/60.0))>=60
    and t.dep>=w.ready+interval '45 minutes'
    and t.dep+make_interval(mins=>c.minutes+greatest(p_min_turn,r.turn_min,30+10*ceil(c.minutes/60.0)::int,45))<=p_slot_end
    and t.dep+make_interval(mins=>c.minutes+30)<=p_duty_start+interval '12 hours'
   order by c.minutes desc,t.dep,x.number limit 8
  )f
 ), scored as (
  select w.*, (w.airport=p_base or not exists(select 1 from public.lat_flex_days fd where fd.pilot_id=p_pilot and fd.active and fd.day>p_day and fd.day<=p_last)
   or exists(select 1 from public.lat_flex_days fd
    join public.company_flights f on f.dep_airport=w.airport
    join public.lat_auto_route_rules r on r.departure=f.dep_airport and r.arrival=f.arr_airport and r.aircraft_type=p_type and r.active
    cross join lateral (select case when f.aircraft_type=p_type then f.block_min else r.block_min end minutes) m
    cross join lateral (select (fd.day+f.dep_utc::time) at time zone 'UTC' dep) t
    where fd.pilot_id=p_pilot and fd.active and fd.day between p_day+1 and least(p_day+3,p_last)
     and public.lat_catalogue_operates(f,fd.day) and m.minutes>=20
     and w.since+m.minutes<9000 and w.condition-greatest(1,ceil(m.minutes/60.0))>=60
     and t.dep-interval '45 minutes'>=w.arrived+interval '30 minutes'+greatest(
      case when p_type in ('A359','B77W') or w.block>480 then interval '14 hours' else interval '12 hours' end,
      w.arrived+interval '30 minutes'-p_duty_start)
     and t.dep+make_interval(mins=>m.minutes+case when p_type in ('A359','B77W') then 120 else 45 end)<=
       case when exists(select 1 from public.lat_flex_days nx where nx.pilot_id=p_pilot and nx.active and nx.day=fd.day+1) then (fd.day+2)::timestamp at time zone 'UTC' else (fd.day+1)::timestamp at time zone 'UTC' end
   )) onward
  from paths w
 )
 select w.block,w.n,w.arrived+interval '30 minutes',w.airport,w.onward,
   w.block+15*(w.n-1)+case when w.airport=p_base then 25 else 0 end-case when w.onward then 0 else 650 end
 from scored w
 order by (w.block+15*(w.n-1)+case when w.airport=p_base then 25 else 0 end-case when w.onward then 0 else 650 end) desc,
  w.arrived desc,w.airport,w.used::text limit 1
$$;
revoke all on function public.lat_roster_path_score(date,text,text,text,timestamptz,timestamptz,timestamptz,timestamptz,int,int,int,int,int,numeric,int,int,int,text[],text,uuid,date) from public,anon,authenticated;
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
  select o.arrival,o.occupied_until into last_loc,last_arr from public.lat_auto_occurrences o where o.reg=a.reg and o.arr_at>=a.updated_at and o.departure_date<p_first and public.lat_auto_source_valid(o)
   and exists(select 1 from public.lat_assignments x where x.departure_date=o.departure_date and x.flight_number=o.flight_number and x.reg=o.reg and x.state='planned' and x.dep_at=o.dep_at and x.arr_at=o.arr_at)
   order by o.arr_at desc limit 1;
  if found then loc:=last_loc;ready_at:=greatest(ready_at,last_arr);end if;
  fleet:=fleet||jsonb_build_object(a.reg,jsonb_build_object('type',a.type,'loc',loc,'ready',ready_at,'since',a.since_check,'condition',a.condition,'anchor',a.updated_at,'date','', 'legs',0,'block',0));
 end loop;
 for d in select g::date from generate_series(p_first::timestamp,p_last::timestamp,interval '1 day') g loop
  if exists(select 1 from public.lat_auto_days z where z.departure_date=d) then continue;end if;
  if (select count(*) from public.company_flights z where public.lat_catalogue_operates(z,d))>1000 then raise exception 'PROGRAMME_TROP_VOLUMINEUX' using errcode='22023';end if;
  -- Keep history fixed for this date: repeat counting applies between duties, not sectors.
  day_history:=prior_rows||out_rows;
  loop
   -- Choose a compatible aircraft AND a pilot in the same query. Continue the
   -- same duty only on the same aircraft and from the last projected arrival.
   with windows as materialized (select * from public.lat_roster_flex_windows(d))
   select f.number,f.dep_airport,f.arr_airport,f.updated_at as source_at,tim.dep,tim.prep,s.key as reg,s.value as st,r.turn_min as turn,r.updated_at as rule_at,case when r.aircraft_type=f.aircraft_type then f.block_min else r.block_min end as minutes,
       v.id as slot,v.flex,v.departure as base,v.pilot_id,public.lat_assign_matricule(v.pilot_id) as matricule,pilots->(v.pilot_id::text) as cstate,pair.back as return_flight
   into ac
   from public.company_flights f
   cross join lateral (select (d+f.dep_utc::time) at time zone 'UTC' as dep,
         ((d+f.dep_utc::time) at time zone 'UTC')-interval '45 minutes' as prep) tim
   cross join jsonb_each(fleet) s join public.lat_auto_route_rules r on r.departure=f.dep_airport and r.arrival=f.arr_airport and r.aircraft_type=s.value->>'type' and r.active
   join public.lat_assign_qualifications q on q.aircraft_type=r.aircraft_type and q.active
   join windows v on v.pilot_id=q.pilot_id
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
   cross join lateral (select case when not v.flex and coalesce(pilots->(v.pilot_id::text)->>'date','')<>d::text and cfg.max_legs>=2 then public.lat_roster_pair(d,f.dep_airport,r.aircraft_type,tim.dep,v.ends_at,least(480,cfg.max_block),cfg.min_turn,(s.value->>'condition')::numeric,(s.value->>'since')::int,reserved.excluded,f.number) end as back) pair
   cross join lateral (select case when r.aircraft_type=f.aircraft_type then f.block_min else r.block_min end minutes) mn
   left join lateral public.lat_roster_path_score(d,r.aircraft_type,f.number,f.arr_airport,tim.dep+make_interval(mins=>mn.minutes),
     tim.dep+make_interval(mins=>mn.minutes+greatest(cfg.min_turn,r.turn_min,30+10*ceil(mn.minutes/60.0)::int,case when r.aircraft_type in ('A359','B77W') then 120 else 45 end)),
     case when pilots->(v.pilot_id::text)->>'date'=d::text then (pilots->(v.pilot_id::text)->>'duty_start')::timestamptz else tim.prep end,v.ends_at,
     mn.minutes+case when pilots->(v.pilot_id::text)->>'date'=d::text then (pilots->(v.pilot_id::text)->>'block')::int else 0 end,
     1+case when pilots->(v.pilot_id::text)->>'date'=d::text then (pilots->(v.pilot_id::text)->>'legs')::int else 0 end,
     mn.minutes+case when s.value->>'date'=d::text then (s.value->>'block')::int else 0 end,
     1+case when s.value->>'date'=d::text then (s.value->>'legs')::int else 0 end,
     (s.value->>'since')::int+mn.minutes,(s.value->>'condition')::numeric-greatest(1,ceil(mn.minutes/60.0)),
     cfg.max_legs,cfg.max_block,cfg.min_turn,reserved.excluded,v.departure,v.pilot_id,p_last) path on v.flex
   where public.lat_catalogue_operates(f,d)
    and not exists(select 1 from public.company_flights z where public.lat_catalogue_operates(z,d) and z.number<>f.number and regexp_replace(z.number,'^LAT0+','LAT')=regexp_replace(f.number,'^LAT0+','LAT'))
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
      else pilots->(v.pilot_id::text)->>'loc'=f.dep_airport and (v.departure=f.dep_airport or (v.flex and pilots->(v.pilot_id::text)->>'base'=v.departure))
       and (pilots->(v.pilot_id::text)->>'released')::timestamptz+
        greatest(make_interval(hours=>case when pilots->(v.pilot_id::text)->>'type' in ('A359','B77W') or (pilots->(v.pilot_id::text)->>'block')::int>480 then 14 else 12 end),
         case when v.flex then (pilots->(v.pilot_id::text)->>'released')::timestamptz-(pilots->(v.pilot_id::text)->>'duty_start')::timestamptz else interval '0' end,
         case when v.flex and (select count(distinct hd) from
           (select (h.value->>'date')::date hd from jsonb_array_elements(day_history) h where h.value->>'pilot'=public.lat_assign_matricule(v.pilot_id)
            union select x.departure_date from public.lat_assignments x where x.pilot_id=v.pilot_id and x.state='planned') days
           where hd between (pilots->(v.pilot_id::text)->>'date')::date-5 and (pilots->(v.pilot_id::text)->>'date')::date)>=6 then interval '36 hours' else interval '0' end)<=tim.prep end
    else v.departure=f.dep_airport end)
    and (case when r.aircraft_type=f.aircraft_type then f.block_min else r.block_min end)<=case when r.aircraft_type in ('A359','B77W') then 720 else 480 end
    and not exists(select 1 from jsonb_each(pilots) p where p.key<>v.pilot_id::text and p.value->>'date'=d::text and p.value->>'return_flight'=f.number)
    and (v.flex or coalesce(pilots->(v.pilot_id::text)->>'date','')<>d::text or pilots->(v.pilot_id::text)->>'return_flight' is null or pilots->(v.pilot_id::text)->>'return_flight'=f.number)
    and (v.flex or coalesce(pilots->(v.pilot_id::text)->>'date','')=d::text or pair.back is not null or cfg.max_legs<2 or public.lat_roster_pair(d,f.dep_airport,r.aircraft_type,tim.dep+interval '1 minute',v.ends_at,least(480,cfg.max_block),cfg.min_turn,(s.value->>'condition')::numeric,(s.value->>'since')::int,reserved.excluded,null) is null)
   order by coalesce(pilots->(v.pilot_id::text)->>'date'=d::text,false) desc,
    history.duties,
    case when v.flex then coalesce(path.score,-1000)-least(240,history.model_count::int*60)-least(80,history.route_count::int*10)-case when history.last_duty is not null and history.last_model=history.last_duty then 60 else 0 end else 0 end desc,
    (pair.back is not null or r.aircraft_type in ('A359','B77W')) desc,
    (case when history.last_duty is not null and history.last_route=history.last_duty then 1 else 0 end
       + case when history.last_duty is not null and history.last_model=history.last_duty then 1 else 0 end),
    history.route_count+history.model_count,history.route_count,history.model_count,
    tim.dep,(r.aircraft_type=f.aircraft_type) desc,f.number,s.key,v.starts_at,v.id limit 1;
   if not found then exit;end if;
   dep:=ac.dep;prep:=ac.prep;
   block:=ac.minutes;arr:=dep+make_interval(mins=>block);turn:=greatest(cfg.min_turn,ac.turn,30+10*ceil(block/60.0)::int,case when ac.st->>'type' in ('A359','B77W') then 120 else 45 end);finish:=arr+make_interval(mins=>turn);release_at:=arr+interval '30 minutes';
   cs:=ac.cstate;crew_key:=ac.pilot_id::text;ac_key:=ac.reg;
   if cs->>'date'=d::text then duty_start:=(cs->>'duty_start')::timestamptz;block_total:=(cs->>'block')::int;leg_count:=(cs->>'legs')::int;else duty_start:=prep;block_total:=0;leg_count:=0;end if;
   out_rows:=out_rows||jsonb_build_array(jsonb_build_object('date',d,'flight',ac.number,'departure',ac.dep_airport,'arrival',ac.arr_airport,'type',ac.st->>'type','reg',ac.reg,'pilot',ac.matricule,'dep_at',dep,'arr_at',arr,'presentation',duty_start,'release_at',release_at,'leg',leg_count+1,'block_min',block,'anchor',ac.st->>'anchor','source_at',ac.source_at,'rule_at',ac.rule_at,'status','forecast','flex_day',ac.flex));
   fleet:=jsonb_set(fleet,array[ac_key],ac.st||jsonb_build_object('loc',ac.arr_airport,'ready',finish,'date',d,'legs',case when ac.st->>'date'=d::text then (ac.st->>'legs')::int+1 else 1 end,'block',case when ac.st->>'date'=d::text then (ac.st->>'block')::int+block else block end,'since',(ac.st->>'since')::int+block,'condition',(ac.st->>'condition')::numeric-greatest(1,ceil(block/60.0))));
   pilots:=jsonb_set(pilots,array[crew_key],jsonb_build_object('date',d,'slot',ac.slot,'reg',ac.reg,'type',ac.st->>'type','loc',ac.arr_airport,'ready',finish,'released',release_at,'duty_start',duty_start,'base',ac.base,'legs',leg_count+1,'block',block_total+block,'return_flight',ac.return_flight));
  end loop;
 end loop;
 -- Keep the public result chronological even when compatible services were selected
 -- in a different order. Preview and publish recompute exactly the same result.
 select coalesce(jsonb_agg(x.value order by x.value->>'dep_at',x.value->>'flight',x.value->>'reg',x.value->>'pilot'),'[]'::jsonb) into out_rows from jsonb_array_elements(out_rows) x;
 return jsonb_build_object('first',p_first,'last',p_last,'rows',out_rows,'mode','forecast');
end $$;

do $guard$
declare tab record; fp jsonb; fingerprints jsonb:='{}';
begin
 for tab in select c.oid,format('%I.%I',n.nspname,c.relname) fqname
 from pg_class c join pg_namespace n on n.oid=c.relnamespace
 where n.nspname='public' and c.relkind in('r','p') and c.relname in ('pilots','tracker_pilots','aircraft_state','aircraft_log','aircraft_bookings','company_flights','lat_assign_availability','lat_assign_qualifications','lat_assignments','lat_auto_settings','lat_auto_route_rules','lat_auto_days','lat_auto_occurrences','lat_crew_rosters','lat_late_dispatches','lat_parked_confirmations','lat_catalogue_archive_20261224','lat_catalogue_provenance_20261224','lat_assignment_declines','lat_programme_cancellations','lat_flex_days','lat_assignment_decline_reconsiderations') order by c.oid
 loop
  execute format('select jsonb_build_array(count(*),md5(coalesce(string_agg(md5(to_jsonb(x)::text),'''' order by md5(to_jsonb(x)::text)),''''))) from %s x',tab.fqname) into fp;
  fingerprints:=fingerprints||jsonb_build_object(tab.fqname,fp);
 end loop;
 if fingerprints is distinct from current_setting('lat.roster_opt_guard')::jsonb then raise exception 'LAT_PLANNING_OPTIMAL_DONNEES_MODIFIEES';end if;
 if has_function_privilege('authenticated','public.lat_roster_path_score(date,text,text,text,timestamptz,timestamptz,timestamptz,timestamptz,int,int,int,int,int,numeric,int,int,int,text[],text,uuid,date)','EXECUTE') or has_function_privilege('anon','public.lat_roster_preview(date,date)','EXECUTE') or not has_function_privilege('authenticated','public.lat_roster_preview(date,date)','EXECUTE') then raise exception 'LAT_PLANNING_OPTIMAL_PRIVILEGES';end if;
end $guard$;
select 'LAT_PLANNING_OPTIMAL_INSTALLE_DONNEES_INCHANGEES' resultat,22 tables_controlees;
commit;
