begin;
-- LAT : planning prévisionnel 14 jours, disponibilité 24 h. Installation seule.
-- Ne crée ni créneau réel, ni affectation, ni réservation, ni publication.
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
 perform set_config('lat.roster_flex_guard',fingerprints::text,true);
end $guard$;
do $versions$
declare p text:=pg_get_functiondef('public.lat_roster_preview(date,date)'::regprocedure); q text:=pg_get_functiondef('public.lat_roster_publish(date,date,jsonb)'::regprocedure);
begin
 if position('history.route_count' in p)=0 or position('lat_catalogue_operates' in p)=0 or position('PLANNING_VIDE' in q)=0 then raise exception 'LAT_VERSION_PLANNING_INATTENDUE';end if;
end $versions$;
-- Virtual forecast windows only: no 24-hour availability rows or reservations.
-- Manual windows remain authoritative except a day explicitly replaced by 24 h.
create or replace function public.lat_roster_flex_windows(p_day date)
returns table(id bigint,pilot_id uuid,departure text,starts_at timestamptz,ends_at timestamptz,flex boolean)
language sql stable security definer set search_path='' as $$
 with bounds as (select p_day::timestamp at time zone 'UTC' lo,(p_day+1)::timestamp at time zone 'UTC' hi),
 flex_days as (
  select f.*,b.lo,b.hi from public.lat_flex_days f cross join bounds b
   where f.day=p_day and f.active
    and (f.replace_manual or not exists(select 1 from public.lat_assign_availability v where v.pilot_id=f.pilot_id and v.active and v.starts_at<b.hi and v.ends_at>b.lo))
 ),
 last_duty as (
  select f.pilot_id,max(a.departure_date) as day from flex_days f join public.lat_assignments a
   on a.pilot_id=f.pilot_id and a.state='planned' and a.departure_date<p_day and a.departure_date>=p_day-3 group by f.pilot_id
 ),
 projected_rest as (
  select ld.pilot_id,max(greatest(a.occupied_until,a.arr_at+interval '30 minutes'))+
    greatest(interval '12 hours',
     max(greatest(a.occupied_until,a.arr_at+interval '30 minutes'))-min(a.occupied_from),
     case when bool_or(a.aircraft_type in ('A359','B77W')) or sum(extract(epoch from(a.arr_at-a.dep_at))/60)>480 then interval '14 hours' else interval '12 hours' end,
     case when (select count(distinct x.departure_date) from public.lat_assignments x where x.pilot_id=ld.pilot_id and x.state='planned' and x.departure_date between ld.day-5 and ld.day)>=6 then interval '36 hours' else interval '0' end)
    as ready_at
  from last_duty ld join public.lat_assignments a on a.pilot_id=ld.pilot_id and a.departure_date=ld.day and a.state='planned' group by ld.pilot_id,ld.day
 ),
 virtual as (
  select f.pilot_id,f.base,
   greatest(f.lo,coalesce((r.rest->>'ready_at')::timestamptz,f.lo),coalesce(pr.ready_at,f.lo)) lo,
   case when exists(select 1 from public.lat_flex_days n where n.pilot_id=f.pilot_id and n.day=p_day+1 and n.active and (n.replace_manual or not exists(select 1 from public.lat_assign_availability m where m.pilot_id=n.pilot_id and m.active and m.starts_at<((p_day+2)::timestamp at time zone 'UTC') and m.ends_at>f.hi))) then (p_day+2)::timestamp at time zone 'UTC' else f.hi end hi
  from flex_days f left join projected_rest pr on pr.pilot_id=f.pilot_id
  cross join lateral (select public.lat_flex_rest_for(f.pilot_id,p_day) rest) r
 )
 select v.id,v.pilot_id,v.departure,v.starts_at,v.ends_at,false
 from public.lat_assign_availability v cross join bounds b
 where v.active and v.starts_at<b.hi and v.ends_at>b.lo
  and not exists(select 1 from flex_days f where f.pilot_id=v.pilot_id)
 union all select -1::bigint,v.pilot_id,v.base,v.lo,v.hi,true from virtual v where v.hi>v.lo
$$;
revoke all on function public.lat_roster_flex_windows(date) from public,anon,authenticated;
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
  if (select count(*) from public.company_flights z where public.lat_catalogue_operates(z,d))>1000 then raise exception 'PROGRAMME_TROP_VOLUMINEUX' using errcode='22023';end if;
  -- Keep history fixed for this date: repeat counting applies between duties, not sectors.
  day_history:=prior_rows||out_rows;
  loop
   -- Choose a compatible aircraft AND a pilot in the same query. Continue the
   -- same duty only on the same aircraft and from the last projected arrival.
   with windows as materialized (select * from public.lat_roster_flex_windows(d))
   select f.number,f.dep_airport,f.arr_airport,f.updated_at as source_at,tim.dep,tim.prep,s.key as reg,s.value as st,r.turn_min as turn,r.updated_at as rule_at,case when r.aircraft_type=f.aircraft_type then f.block_min else r.block_min end as minutes,
       v.id as slot,v.flex,v.pilot_id,public.lat_assign_matricule(v.pilot_id) as matricule,pilots->(v.pilot_id::text) as cstate,pair.back as return_flight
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
   cross join lateral (select case when coalesce(pilots->(v.pilot_id::text)->>'date','')<>d::text and cfg.max_legs>=2 then public.lat_roster_pair(d,f.dep_airport,r.aircraft_type,tim.dep,v.ends_at,least(480,cfg.max_block),cfg.min_turn,(s.value->>'condition')::numeric,(s.value->>'since')::int,reserved.excluded,f.number) end as back) pair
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
      else pilots->(v.pilot_id::text)->>'loc'=f.dep_airport and v.departure=f.dep_airport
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
   out_rows:=out_rows||jsonb_build_array(jsonb_build_object('date',d,'flight',ac.number,'departure',ac.dep_airport,'arrival',ac.arr_airport,'type',ac.st->>'type','reg',ac.reg,'pilot',ac.matricule,'dep_at',dep,'arr_at',arr,'presentation',duty_start,'release_at',release_at,'leg',leg_count+1,'block_min',block,'anchor',ac.st->>'anchor','source_at',ac.source_at,'rule_at',ac.rule_at,'status','forecast','flex_day',ac.flex));
   fleet:=jsonb_set(fleet,array[ac_key],ac.st||jsonb_build_object('loc',ac.arr_airport,'ready',finish,'date',d,'legs',case when ac.st->>'date'=d::text then (ac.st->>'legs')::int+1 else 1 end,'block',case when ac.st->>'date'=d::text then (ac.st->>'block')::int+block else block end,'since',(ac.st->>'since')::int+block,'condition',(ac.st->>'condition')::numeric-greatest(1,ceil(block/60.0))));
   pilots:=jsonb_set(pilots,array[crew_key],jsonb_build_object('date',d,'slot',ac.slot,'reg',ac.reg,'type',ac.st->>'type','loc',ac.arr_airport,'ready',finish,'released',release_at,'duty_start',duty_start,'legs',leg_count+1,'block',block_total+block,'return_flight',ac.return_flight));
  end loop;
 end loop;
 -- Keep the public result chronological even when compatible services were selected
 -- in a different order. Preview and publish recompute exactly the same result.
 select coalesce(jsonb_agg(x.value order by x.value->>'dep_at',x.value->>'flight',x.value->>'reg',x.value->>'pilot'),'[]'::jsonb) into out_rows from jsonb_array_elements(out_rows) x;
 return jsonb_build_object('first',p_first,'last',p_last,'rows',out_rows,'mode','forecast');
end $$;

create or replace function public.lat_roster_publish(p_first date,p_last date,p_expected jsonb) returns integer
language plpgsql security definer set search_path='' as $$
declare actual jsonb;
begin
 if not public.lat_assign_direction() then raise exception 'DIRECTION_SEULEMENT' using errcode='42501';end if;
 if current_setting('transaction_isolation')<>'read committed' then raise exception 'ISOLATION_NON_SUPPORTEE' using errcode='40001';end if;
 if p_expected is null or pg_column_size(p_expected)>2000000 then raise exception 'APERCU_INVALIDE' using errcode='22023';end if;
 lock table public.company_flights,public.pilots,public.tracker_pilots,public.aircraft_state,public.aircraft_log,public.aircraft_bookings,public.lat_assign_availability,public.lat_assign_qualifications,public.lat_assignments,public.lat_auto_settings,public.lat_auto_route_rules,public.lat_auto_days,public.lat_auto_occurrences,public.lat_crew_rosters,public.lat_flex_days in share row exclusive mode nowait;
 actual:=public.lat_roster_preview(p_first,p_last);
 if jsonb_array_length(actual->'rows')=0 then raise exception 'PLANNING_VIDE' using errcode='22023';end if;
 if actual is distinct from p_expected then raise exception 'APERCU_MODIFIE_RECALCULER' using errcode='40001';end if;
 insert into public.lat_crew_rosters(singleton,first_day,last_day,rows,published_by) values (true,p_first,p_last,actual->'rows',auth.uid())
 on conflict(singleton) do update set first_day=excluded.first_day,last_day=excluded.last_day,rows=coalesce((select jsonb_agg(x.value) from jsonb_array_elements(public.lat_crew_rosters.rows) x where x.value->>'date'=(now() at time zone 'UTC')::date::text),'[]'::jsonb)||excluded.rows,published_at=now(),published_by=excluded.published_by;
 return jsonb_array_length(actual->'rows');
end $$;

create or replace function public.lat_roster_read() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare me text; result jsonb; r public.lat_crew_rosters;
begin
 if not public.lat_assign_actor(auth.uid()) then raise exception 'PILOTE_NON_AUTORISE' using errcode='42501';end if;
 me:=public.lat_assign_matricule(auth.uid());select * into r from public.lat_crew_rosters where singleton;
 if not found then return jsonb_build_object('published',false,'rows','[]'::jsonb);end if;
 select coalesce(jsonb_agg(x.value||jsonb_build_object('review',not exists(select 1 from public.lat_assign_qualifications q where q.pilot_id=auth.uid() and q.active and q.aircraft_type=x.value->>'type') or not exists(select 1 from public.lat_roster_flex_windows((x.value->>'date')::date) v where v.pilot_id=auth.uid() and v.starts_at<=(x.value->>'presentation')::timestamptz and v.ends_at>=(x.value->>'release_at')::timestamptz) or not exists(select 1 from public.company_flights f where f.number=x.value->>'flight' and f.active and f.updated_at=(x.value->>'source_at')::timestamptz) or not exists(select 1 from public.aircraft_state a where a.reg=x.value->>'reg' and a.active and a.pending_maint=0 and not a.pending_hard and a.condition>=60)) order by x.value->>'dep_at'),'[]'::jsonb) into result from jsonb_array_elements(r.rows) x where x.value->>'pilot'=me;
 return jsonb_build_object('published',true,'first',r.first_day,'last',r.last_day,'published_at',r.published_at,'rows',result);
end $$;

create or replace function public.lat_roster_read_direction() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare result jsonb; r public.lat_crew_rosters;
begin
 if not public.lat_assign_direction() then raise exception 'DIRECTION_SEULEMENT' using errcode='42501';end if;
 select * into r from public.lat_crew_rosters where singleton;
 if not found then return jsonb_build_object('published',false,'rows','[]'::jsonb);end if;
 select coalesce(jsonb_agg(x.value||jsonb_build_object('review',not exists(select 1 from public.lat_assign_qualifications q where q.active and q.aircraft_type=x.value->>'type' and public.lat_assign_matricule(q.pilot_id)=x.value->>'pilot' and public.lat_assign_actor(q.pilot_id)) or not exists(select 1 from public.lat_roster_flex_windows((x.value->>'date')::date) v where public.lat_assign_matricule(v.pilot_id)=x.value->>'pilot' and v.starts_at<=(x.value->>'presentation')::timestamptz and v.ends_at>=(x.value->>'release_at')::timestamptz) or not exists(select 1 from public.company_flights f where f.number=x.value->>'flight' and f.active and f.updated_at=(x.value->>'source_at')::timestamptz) or not exists(select 1 from public.aircraft_state a where a.reg=x.value->>'reg' and a.active and a.pending_maint=0 and not a.pending_hard and a.condition>=60)) order by x.value->>'dep_at'),'[]'::jsonb) into result from jsonb_array_elements(r.rows) x;
 return jsonb_build_object('published',true,'first',r.first_day,'last',r.last_day,'published_at',r.published_at,'rows',result);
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
 if fingerprints is distinct from current_setting('lat.roster_flex_guard')::jsonb then raise exception 'LAT_PLANNING_24H_DONNEES_MODIFIEES';end if;
 if has_function_privilege('authenticated','public.lat_roster_flex_windows(date)','EXECUTE') or has_function_privilege('anon','public.lat_roster_preview(date,date)','EXECUTE') or has_function_privilege('anon','public.lat_roster_read()','EXECUTE') or not has_function_privilege('authenticated','public.lat_roster_preview(date,date)','EXECUTE') or not has_function_privilege('authenticated','public.lat_roster_read()','EXECUTE') then raise exception 'LAT_PLANNING_24H_PRIVILEGES';end if;
end $guard$;
select 'LAT_PLANNING_24H_INSTALLE_DONNEES_INCHANGEES' resultat,22 tables_controlees;
commit;
