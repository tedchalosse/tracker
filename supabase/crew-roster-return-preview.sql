begin;
-- Choose an actual same-day outbound/return pair using only the catalogue and
-- verified route/model rules. No flight, aircraft or position is fabricated.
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
 and t.gd>=p_earliest and t.bd>=t.gd+make_interval(mins=>t.gb+greatest(p_min_turn,gr.turn_min,30+10*ceil(t.gb/60.0)::int,45)+45)
 and t.bd+make_interval(mins=>t.bb+greatest(p_min_turn,br.turn_min,30+10*ceil(t.bb/60.0)::int,45))<=p_slot_end
 and t.bd+make_interval(mins=>t.bb+30)<=t.gd-interval '45 minutes'+interval '12 hours'
 order by t.gd,t.bd,go.number,back.number limit 1
$$;
revoke all on function public.lat_roster_pair(date,text,text,timestamptz,timestamptz,integer,integer,numeric,integer,text[],text) from public,anon,authenticated;

create or replace function public.lat_roster_preview(p_first date,p_last date) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare today date:=(now() at time zone 'UTC')::date; d date; cfg public.lat_auto_settings;
 f record; ac record; crew record; a record; state jsonb; cs jsonb; fleet jsonb:='{}'; pilots jsonb:='{}'; out_rows jsonb:='[]';
 dep timestamptz; arr timestamptz; prep timestamptz; finish timestamptz; release_at timestamptz; turn integer; block integer;
 loc text; ready_at timestamptz; last_arr timestamptz; last_loc text; duty_start timestamptz; block_total int; leg_count int; crew_key text; ac_key text;
begin
 if not public.lat_assign_direction() then raise exception 'DIRECTION_SEULEMENT' using errcode='42501';end if;
 if p_first is null or p_last is null or p_first<today+1 or p_last<p_first or p_last>today+14 then raise exception 'DATE_UTC_INVALIDE' using errcode='22023';end if;
 select * into cfg from public.lat_auto_settings where singleton;
 if not cfg.enabled then raise exception 'MODE_AUTO_NON_ACTIF' using errcode='22023';end if;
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
  for f in select z.* from public.company_flights z where z.active and extract(isodow from d)::smallint=any(z.days) order by z.dep_utc,z.number loop
   dep:=(d+f.dep_utc::time) at time zone 'UTC';prep:=dep-interval '45 minutes';
   if exists(select 1 from public.company_flights z where z.active and z.number<>f.number and extract(isodow from d)::smallint=any(z.days) and regexp_replace(z.number,'^LAT0+','LAT')=regexp_replace(f.number,'^LAT0+','LAT')) then continue;end if;
   -- Choose a compatible aircraft AND a pilot in the same query. Continue the
   -- same duty only on the same aircraft and from the last projected arrival.
   select s.key as reg,s.value as st,r.turn_min as turn,r.updated_at as rule_at,case when r.aircraft_type=f.aircraft_type then f.block_min else r.block_min end as minutes,
       v.id as slot,v.pilot_id,public.lat_assign_matricule(v.pilot_id) as matricule,pilots->(v.pilot_id::text) as cstate,pair.back as return_flight
   into ac
   from jsonb_each(fleet) s join public.lat_auto_route_rules r on r.departure=f.dep_airport and r.arrival=f.arr_airport and r.aircraft_type=s.value->>'type' and r.active
   join public.lat_assign_qualifications q on q.aircraft_type=r.aircraft_type and q.active
   join public.lat_assign_availability v on v.pilot_id=q.pilot_id and v.active
   cross join lateral (select coalesce(array_agg(p.value->>'return_flight') filter(where p.value->>'date'=d::text and p.value->>'return_flight' is not null),array[]::text[]) as excluded from jsonb_each(pilots) p) reserved
   cross join lateral (select case when coalesce(pilots->(v.pilot_id::text)->>'date','')<>d::text and cfg.max_legs>=2 then public.lat_roster_pair(d,f.dep_airport,r.aircraft_type,dep,v.ends_at,least(480,cfg.max_block),cfg.min_turn,(s.value->>'condition')::numeric,(s.value->>'since')::int,reserved.excluded,f.number) end as back) pair
   where s.value->>'loc'=f.dep_airport and (s.value->>'ready')::timestamptz<=prep
    and (r.aircraft_type=f.aircraft_type or r.block_min is not null)
    and (s.value->>'since')::int+(case when r.aircraft_type=f.aircraft_type then f.block_min else r.block_min end)<9000
    and (s.value->>'condition')::numeric-greatest(1,ceil((case when r.aircraft_type=f.aircraft_type then f.block_min else r.block_min end)/60.0))>=60
    and (case when s.value->>'date'=d::text then (s.value->>'legs')::int else 0 end)<cfg.max_legs
    and (case when s.value->>'date'=d::text then (s.value->>'block')::int else 0 end)+(case when r.aircraft_type=f.aircraft_type then f.block_min else r.block_min end)<=cfg.max_block
    and public.lat_assign_actor(v.pilot_id) and v.starts_at<=prep and v.ends_at>=dep+make_interval(mins=>(case when r.aircraft_type=f.aircraft_type then f.block_min else r.block_min end)+greatest(cfg.min_turn,r.turn_min,30+10*ceil((case when r.aircraft_type=f.aircraft_type then f.block_min else r.block_min end)/60.0)::int,case when r.aircraft_type in ('A359','B77W') then 120 else 45 end))
    and not exists(select 1 from public.aircraft_bookings b where b.user_id=v.pilot_id and b.until>prep and b.kind='vol')
    and not exists(select 1 from public.lat_assignments z where z.pilot_id=v.pilot_id and z.state='planned' and z.occupied_until>prep-interval '12 hours' and z.occupied_from<dep+make_interval(mins=>(case when r.aircraft_type=f.aircraft_type then f.block_min else r.block_min end)+750))
    and (case when pilots ? (v.pilot_id::text) then
      case when pilots->(v.pilot_id::text)->>'date'=d::text then
       (pilots->(v.pilot_id::text)->>'slot')::bigint=v.id and pilots->(v.pilot_id::text)->>'reg'=s.key and pilots->(v.pilot_id::text)->>'loc'=f.dep_airport
       and (pilots->(v.pilot_id::text)->>'ready')::timestamptz<=prep and (pilots->(v.pilot_id::text)->>'legs')::int<4
       and (pilots->(v.pilot_id::text)->>'block')::int+(case when r.aircraft_type=f.aircraft_type then f.block_min else r.block_min end)<=480
       and dep+make_interval(mins=>(case when r.aircraft_type=f.aircraft_type then f.block_min else r.block_min end)+30)<=(pilots->(v.pilot_id::text)->>'duty_start')::timestamptz+interval '12 hours'
      else pilots->(v.pilot_id::text)->>'loc'=f.dep_airport and v.departure=f.dep_airport and (pilots->(v.pilot_id::text)->>'released')::timestamptz+make_interval(hours=>case when (pilots->(v.pilot_id::text)->>'block')::int>480 then 14 else 12 end)<=prep end
    else v.departure=f.dep_airport end)
    and (case when r.aircraft_type=f.aircraft_type then f.block_min else r.block_min end)<=case when r.aircraft_type in ('A359','B77W') then 720 else 480 end
    and not exists(select 1 from jsonb_each(pilots) p where p.key<>v.pilot_id::text and p.value->>'date'=d::text and p.value->>'return_flight'=f.number)
    and (coalesce(pilots->(v.pilot_id::text)->>'date','')<>d::text or pilots->(v.pilot_id::text)->>'return_flight' is null or pilots->(v.pilot_id::text)->>'return_flight'=f.number)
    and (coalesce(pilots->(v.pilot_id::text)->>'date','')=d::text or pair.back is not null or cfg.max_legs<2 or public.lat_roster_pair(d,f.dep_airport,r.aircraft_type,dep+interval '1 minute',v.ends_at,least(480,cfg.max_block),cfg.min_turn,(s.value->>'condition')::numeric,(s.value->>'since')::int,reserved.excluded,null) is null)
   order by (pair.back is not null) desc,(pilots->(v.pilot_id::text)->>'date'=d::text) desc nulls last,(r.aircraft_type=f.aircraft_type) desc,s.key,v.starts_at,v.id limit 1;
   if not found then continue;end if;
   block:=ac.minutes;arr:=dep+make_interval(mins=>block);turn:=greatest(cfg.min_turn,ac.turn,30+10*ceil(block/60.0)::int,case when ac.st->>'type' in ('A359','B77W') then 120 else 45 end);finish:=arr+make_interval(mins=>turn);release_at:=arr+interval '30 minutes';
   cs:=ac.cstate;crew_key:=ac.pilot_id::text;ac_key:=ac.reg;
   if cs->>'date'=d::text then duty_start:=(cs->>'duty_start')::timestamptz;block_total:=(cs->>'block')::int;leg_count:=(cs->>'legs')::int;else duty_start:=prep;block_total:=0;leg_count:=0;end if;
   out_rows:=out_rows||jsonb_build_array(jsonb_build_object('date',d,'flight',f.number,'departure',f.dep_airport,'arrival',f.arr_airport,'type',ac.st->>'type','reg',ac.reg,'pilot',ac.matricule,'dep_at',dep,'arr_at',arr,'presentation',duty_start,'release_at',release_at,'leg',leg_count+1,'block_min',block,'anchor',ac.st->>'anchor','source_at',f.updated_at,'rule_at',ac.rule_at,'status','forecast'));
   fleet:=jsonb_set(fleet,array[ac_key],ac.st||jsonb_build_object('loc',f.arr_airport,'ready',finish,'date',d,'legs',case when ac.st->>'date'=d::text then (ac.st->>'legs')::int+1 else 1 end,'block',case when ac.st->>'date'=d::text then (ac.st->>'block')::int+block else block end,'since',(ac.st->>'since')::int+block,'condition',(ac.st->>'condition')::numeric-greatest(1,ceil(block/60.0))));
   pilots:=jsonb_set(pilots,array[crew_key],jsonb_build_object('date',d,'slot',ac.slot,'reg',ac.reg,'loc',f.arr_airport,'ready',finish,'released',release_at,'duty_start',duty_start,'legs',leg_count+1,'block',block_total+block,'return_flight',ac.return_flight));
  end loop;
 end loop;
 return jsonb_build_object('first',p_first,'last',p_last,'rows',out_rows,'mode','forecast');
end $$;

create or replace function public.lat_roster_publish(p_first date,p_last date,p_expected jsonb) returns integer
language plpgsql security definer set search_path='' as $$
declare actual jsonb;
begin
 if not public.lat_assign_direction() then raise exception 'DIRECTION_SEULEMENT' using errcode='42501';end if;
 if current_setting('transaction_isolation')<>'read committed' then raise exception 'ISOLATION_NON_SUPPORTEE' using errcode='40001';end if;
 if p_expected is null or pg_column_size(p_expected)>2000000 then raise exception 'APERCU_INVALIDE' using errcode='22023';end if;
 lock table public.company_flights,public.pilots,public.tracker_pilots,public.aircraft_state,public.aircraft_bookings,public.lat_assign_availability,public.lat_assign_qualifications,public.lat_assignments,public.lat_auto_settings,public.lat_auto_route_rules,public.lat_auto_days,public.lat_auto_occurrences,public.lat_crew_rosters in share row exclusive mode nowait;
 actual:=public.lat_roster_preview(p_first,p_last);
 if jsonb_array_length(actual->'rows')=0 then raise exception 'PLANNING_VIDE' using errcode='22023';end if;
 if actual is distinct from p_expected then raise exception 'APERCU_MODIFIE_RECALCULER' using errcode='40001';end if;
 insert into public.lat_crew_rosters(singleton,first_day,last_day,rows,published_by) values (true,p_first,p_last,actual->'rows',auth.uid())
 on conflict(singleton) do update set first_day=excluded.first_day,last_day=excluded.last_day,rows=coalesce((select jsonb_agg(x.value) from jsonb_array_elements(public.lat_crew_rosters.rows) x where x.value->>'date'=(now() at time zone 'UTC')::date::text),'[]'::jsonb)||excluded.rows,published_at=now(),published_by=excluded.published_by;
 return jsonb_array_length(actual->'rows');
end $$;

create or replace function public.lat_roster_read_direction() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare result jsonb; r public.lat_crew_rosters;
begin
 if not public.lat_assign_direction() then raise exception 'DIRECTION_SEULEMENT' using errcode='42501';end if;
 select * into r from public.lat_crew_rosters where singleton;
 if not found then return jsonb_build_object('published',false,'rows','[]'::jsonb);end if;
 select coalesce(jsonb_agg(x.value||jsonb_build_object('review',not exists(select 1 from public.lat_assign_qualifications q where q.active and q.aircraft_type=x.value->>'type' and public.lat_assign_matricule(q.pilot_id)=x.value->>'pilot' and public.lat_assign_actor(q.pilot_id)) or not exists(select 1 from public.lat_assign_availability v where v.active and public.lat_assign_matricule(v.pilot_id)=x.value->>'pilot' and v.starts_at<=(x.value->>'presentation')::timestamptz and v.ends_at>=(x.value->>'release_at')::timestamptz) or not exists(select 1 from public.company_flights f where f.number=x.value->>'flight' and f.active and f.updated_at=(x.value->>'source_at')::timestamptz) or not exists(select 1 from public.aircraft_state a where a.reg=x.value->>'reg' and a.active and a.pending_maint=0 and not a.pending_hard and a.condition>=60)) order by x.value->>'dep_at'),'[]'::jsonb) into result from jsonb_array_elements(r.rows) x;
 return jsonb_build_object('published',true,'first',r.first_day,'last',r.last_day,'published_at',r.published_at,'rows',result);
end $$;
revoke all on function public.lat_roster_read_direction() from public,anon,authenticated;
grant execute on function public.lat_roster_read_direction() to authenticated;

commit;
