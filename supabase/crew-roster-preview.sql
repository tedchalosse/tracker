-- Test.24 staging only. No migration-time writes to programme, fleet,
-- qualifications, bookings, pilot records or confirmed assignments.
-- Future day-of generation can prioritize the published roster; existing official dates remain unchanged.
begin;
create table if not exists public.lat_crew_rosters(
  singleton boolean primary key default true check(singleton),
  first_day date not null, last_day date not null check(last_day>=first_day and last_day<=first_day+13),
  rows jsonb not null check(jsonb_typeof(rows)='array'),
  published_at timestamptz not null default now(), published_by uuid references public.pilots(id) on delete set null
);
alter table public.lat_crew_rosters enable row level security;
revoke all on public.lat_crew_rosters from public,anon,authenticated;

-- Atomically declare separate UTC duty windows; never a continuous multi-day shift.
create or replace function public.lat_roster_calendar(p_slots jsonb) returns integer
language plpgsql security definer set search_path='' as $$
declare x jsonb; n integer:=0; st timestamptz; en timestamptz; dep text; existing_id bigint;
begin
 if not public.lat_assign_actor(auth.uid()) then raise exception 'PILOTE_NON_AUTORISE' using errcode='42501';end if;
 if p_slots is null or jsonb_typeof(p_slots)<>'array' or jsonb_array_length(p_slots) not between 1 and 14 then raise exception 'CALENDRIER_INVALIDE' using errcode='22023';end if;
 lock table public.lat_assign_availability in share row exclusive mode nowait;
 for x in select value from jsonb_array_elements(p_slots) loop
  if jsonb_typeof(x)<>'object' or coalesce(x->>'start','') !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$' or coalesce(x->>'end','') !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$' then raise exception 'CALENDRIER_INVALIDE' using errcode='22023';end if;
  st:=(x->>'start')::timestamptz;en:=(x->>'end')::timestamptz;dep:=x->>'departure';
  if st<now() or en<=st or en>st+interval '16 hours' or en>now()+interval '14 days' or dep is null or dep!~'^[A-Z0-9]{4}$' then raise exception 'CALENDRIER_INVALIDE' using errcode='22023';end if;
  -- Exact duplicate is harmless; conflicting overlap rolls the whole calendar back.
  select v.id into existing_id from public.lat_assign_availability v where v.pilot_id=auth.uid() and v.active and v.starts_at=st and v.ends_at=en and v.departure=dep;
  if not found then perform public.lat_assign_available(st,en,dep);n:=n+1;end if;
 end loop;
 return n;
end $$;

-- Forecast only: future official occurrences remain immutable. The projection
-- uses published catalogue times, accepted route/model rules, recorded fleet and
-- volunteers. No position or booking is written. Each daily duty is capped at
-- 12h (45min prep, 30min debrief), 8h block, 4 legs and 12h rest;
-- one A359/B77W long sector may reach 12h block /14h duty, then 14h rest. Simulation limits.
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
       v.id as slot,v.pilot_id,public.lat_assign_matricule(v.pilot_id) as matricule,pilots->(v.pilot_id::text) as cstate
   into ac
   from jsonb_each(fleet) s join public.lat_auto_route_rules r on r.departure=f.dep_airport and r.arrival=f.arr_airport and r.aircraft_type=s.value->>'type' and r.active
   join public.lat_assign_qualifications q on q.aircraft_type=r.aircraft_type and q.active
   join public.lat_assign_availability v on v.pilot_id=q.pilot_id and v.active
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
   order by (pilots->(v.pilot_id::text)->>'date'=d::text) desc nulls last,(r.aircraft_type=f.aircraft_type) desc,s.key,v.starts_at,v.id limit 1;
   if not found then continue;end if;
   block:=ac.minutes;arr:=dep+make_interval(mins=>block);turn:=greatest(cfg.min_turn,ac.turn,30+10*ceil(block/60.0)::int,case when ac.st->>'type' in ('A359','B77W') then 120 else 45 end);finish:=arr+make_interval(mins=>turn);release_at:=arr+interval '30 minutes';
   cs:=ac.cstate;crew_key:=ac.pilot_id::text;ac_key:=ac.reg;
   if cs->>'date'=d::text then duty_start:=(cs->>'duty_start')::timestamptz;block_total:=(cs->>'block')::int;leg_count:=(cs->>'legs')::int;else duty_start:=prep;block_total:=0;leg_count:=0;end if;
   out_rows:=out_rows||jsonb_build_array(jsonb_build_object('date',d,'flight',f.number,'departure',f.dep_airport,'arrival',f.arr_airport,'type',ac.st->>'type','reg',ac.reg,'pilot',ac.matricule,'dep_at',dep,'arr_at',arr,'presentation',duty_start,'release_at',release_at,'leg',leg_count+1,'block_min',block,'anchor',ac.st->>'anchor','source_at',f.updated_at,'rule_at',ac.rule_at,'status','forecast'));
   fleet:=jsonb_set(fleet,array[ac_key],ac.st||jsonb_build_object('loc',f.arr_airport,'ready',finish,'date',d,'legs',case when ac.st->>'date'=d::text then (ac.st->>'legs')::int+1 else 1 end,'block',case when ac.st->>'date'=d::text then (ac.st->>'block')::int+block else block end,'since',(ac.st->>'since')::int+block,'condition',(ac.st->>'condition')::numeric-greatest(1,ceil(block/60.0))));
   pilots:=jsonb_set(pilots,array[crew_key],jsonb_build_object('date',d,'slot',ac.slot,'reg',ac.reg,'loc',f.arr_airport,'ready',finish,'released',release_at,'duty_start',duty_start,'legs',leg_count+1,'block',block_total+block));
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
 if actual is distinct from p_expected then raise exception 'APERCU_MODIFIE_RECALCULER' using errcode='40001';end if;
 insert into public.lat_crew_rosters(singleton,first_day,last_day,rows,published_by) values (true,p_first,p_last,actual->'rows',auth.uid())
 on conflict(singleton) do update set first_day=excluded.first_day,last_day=excluded.last_day,rows=coalesce((select jsonb_agg(x.value) from jsonb_array_elements(public.lat_crew_rosters.rows) x where x.value->>'date'=(now() at time zone 'UTC')::date::text),'[]'::jsonb)||excluded.rows,published_at=now(),published_by=excluded.published_by;
 return jsonb_array_length(actual->'rows');
end $$;

-- Pilot sees only their own published roster; Direction can read all. Every row
-- remains forecast, never a confirmed assignment or a permission to book.
create or replace function public.lat_roster_read() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare me text; result jsonb; r public.lat_crew_rosters;
begin
 if not public.lat_assign_actor(auth.uid()) then raise exception 'PILOTE_NON_AUTORISE' using errcode='42501';end if;
 me:=public.lat_assign_matricule(auth.uid());select * into r from public.lat_crew_rosters where singleton;
 if not found then return jsonb_build_object('published',false,'rows','[]'::jsonb);end if;
 select coalesce(jsonb_agg(x.value||jsonb_build_object('review',not exists(select 1 from public.lat_assign_qualifications q where q.pilot_id=auth.uid() and q.active and q.aircraft_type=x.value->>'type') or not exists(select 1 from public.lat_assign_availability v where v.pilot_id=auth.uid() and v.active and v.starts_at<=(x.value->>'presentation')::timestamptz and v.ends_at>=(x.value->>'release_at')::timestamptz) or not exists(select 1 from public.company_flights f where f.number=x.value->>'flight' and f.active and f.updated_at=(x.value->>'source_at')::timestamptz) or not exists(select 1 from public.aircraft_state a where a.reg=x.value->>'reg' and a.active and a.pending_maint=0 and not a.pending_hard and a.condition>=60)) order by x.value->>'dep_at'),'[]'::jsonb) into result from jsonb_array_elements(r.rows) x where x.value->>'pilot'=me;
 return jsonb_build_object('published',true,'first',r.first_day,'last',r.last_day,'published_at',r.published_at,'rows',result);
end $$;

-- A forecast is only a target for day-of operations; strict existing readiness,
-- qualifications, booking and position checks remain in force.
create or replace function public.lat_roster_row(p_day date,p_flight text) returns jsonb
language sql stable security definer set search_path='' as $$
 select x.value from public.lat_crew_rosters r cross join lateral jsonb_array_elements(r.rows) x
 where r.singleton and x.value->>'date'=p_day::text and x.value->>'flight'=p_flight
 limit 1
$$;
create or replace function public.lat_roster_origin(v public.lat_assign_availability,p_reg text,p_dep text,p_day date,p_prep timestamptz) returns boolean
language sql stable security definer set search_path='' as $$
 select v.departure=p_dep or exists(select 1 from public.lat_assignments prev
  join public.aircraft_state s on s.reg=prev.reg
  where prev.pilot_id=v.pilot_id and prev.availability_id=v.id and prev.reg=p_reg and prev.departure_date=p_day and prev.state='planned'
   and prev.arrival=p_dep and prev.occupied_until<=p_prep and prev.occupied_until<=now()
   and s.location=p_dep and s.updated_at>prev.arr_at and s.updated_at<=now()+interval '15 seconds')
$$;
revoke all on function public.lat_roster_row(date,text),public.lat_roster_origin(public.lat_assign_availability,text,text,date,timestamptz) from public,anon,authenticated;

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
    where s.value->>'location'=f.dep_airport and (s.value->>'ready_at')::timestamptz<=v_begin
      and (not v_roster_day or (s.key=v_roster->>'reg' and r.aircraft_type=v_roster->>'type' and r.updated_at=(v_roster->>'rule_at')::timestamptz and (case when r.aircraft_type=f.aircraft_type then f.block_min else r.block_min end)=(v_roster->>'block_min')::int))
      and (s.value->>'legs')::int<cfg.max_legs
      and (r.aircraft_type=f.aircraft_type or r.block_min is not null)
      and (s.value->>'block')::int+(case when r.aircraft_type=f.aircraft_type then f.block_min else r.block_min end)<=cfg.max_block
      and (s.value->>'since')::int+(case when r.aircraft_type=f.aircraft_type then f.block_min else r.block_min end)<9000
      and (s.value->>'condition')::numeric-greatest(1,ceil((case when r.aircraft_type=f.aircraft_type then f.block_min else r.block_min end)/60.0))>=60
    order by (r.aircraft_type=f.aircraft_type) desc,(s.value->>'legs')::int,s.key limit 1;
    if not found then v_row:=v_row||jsonb_build_object('status','unassigned','reason','CAPACITE_NON_CONFIRMEE');
    else
      v_block:=ac.block_min;v_arr:=v_dep+make_interval(mins=>v_block);
      v_turn:=greatest(cfg.min_turn,ac.turn_min,30+10*ceil(v_block/60.0)::int,case when ac.st->>'type' in ('A359','B77W') then 120 else 45 end);
      v_end:=v_arr+make_interval(mins=>v_turn);
      v_selected:=v_selected+1;
      v_row:=v_row||jsonb_build_object('status','candidate','type',ac.st->>'type','reg',ac.reg,'block_min',v_block,'arr_at',v_arr,'turn_min',v_turn,
       'occupied_from',v_begin,'occupied_until',v_end,'rule_at',ac.rule_at,'initial_location',ac.st->>'initial_location','state_at',ac.st->>'state_at',
       'rotation_order',(ac.st->>'legs')::int+1);
      -- Projected state only, in this local JSON; never UPDATE aircraft_state.
      v_states:=jsonb_set(v_states,array[ac.reg],ac.st||jsonb_build_object('location',f.arr_airport,'ready_at',v_end,'legs',(ac.st->>'legs')::int+1,
        'block',(ac.st->>'block')::int+v_block,'since',(ac.st->>'since')::int+v_block,'condition',(ac.st->>'condition')::numeric-greatest(1,ceil(v_block/60.0))));
    end if;
  end if;
  v_rows:=v_rows||jsonb_build_array(v_row);
 end loop;
 return jsonb_build_object('date',p_day,'status','preview','limits',v_limits,'enabled',cfg.enabled,'rows',v_rows,'ready_aircraft',v_ready,
 'selected_count',v_selected,'source_count',v_source,'policy','approved_routes_only_capacity_recorded_initial_position_planned_rotations');
end $$;


create or replace function public.lat_assign_review(a public.lat_assignments) returns boolean
language sql stable security definer set search_path='' as $$
 select a.state='planned' and (
  not public.lat_assign_actor(a.pilot_id)
  or not exists(select 1 from public.lat_assign_availability v where v.id=a.availability_id and v.pilot_id=a.pilot_id and v.active
    and public.lat_roster_origin(v,a.reg,a.departure,a.departure_date,a.occupied_from) and v.starts_at<=a.occupied_from and v.ends_at>=a.occupied_until)
  or not exists(select 1 from public.lat_assign_qualifications q where q.pilot_id=a.pilot_id and q.aircraft_type=a.aircraft_type and q.active)
  or not exists(select 1 from public.lat_auto_effective_rows(a.departure_date) f where f.number=a.flight_number and f.updated_at=a.programme_at and f.source_valid
    and f.aircraft_type=a.aircraft_type and f.dep_airport=a.departure and f.arr_airport=a.arrival and (f.planned_reg is null or f.planned_reg=a.reg))
  or exists(select 1 from public.lat_auto_effective_rows(a.departure_date) f2 where f2.number<>a.flight_number
    and regexp_replace(f2.number,'^LAT0+','LAT')=regexp_replace(a.flight_number,'^LAT0+','LAT'))
  or not exists(select 1 from public.aircraft_state s where s.reg=a.reg and s.active and s.type=a.aircraft_type
    and s.location=a.departure and s.condition>=60 and s.pending_maint=0 and not s.pending_hard and s.since_check>=0
    and s.since_check+ceil(extract(epoch from (a.arr_at-a.dep_at))/60)::integer <9000
    and s.updated_at between now()-interval '24 hours' and now()+interval '15 seconds')
  or exists(select 1 from public.aircraft_bookings b where b.until>now() and (b.reg=a.reg or b.user_id=a.pilot_id)
    and (b.kind<>'vol' or b.user_id<>a.pilot_id or b.reg<>a.reg))
 )
$$;
create or replace function public.lat_assign_preview(p_day date) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
 f record; old_plan public.lat_assignments; ac record; crew record;
 v_today date:=(now() at time zone 'UTC')::date;
 v_depart timestamptz; v_arrive timestamptz; v_begin timestamptz; v_end timestamptz; v_turn integer;
 v_rows jsonb:='[]'; v_row jsonb; used_regs text[]:='{}'; used_pilots uuid[]:='{}'; v_roster jsonb; 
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
  elsif v_begin<=now() then
    v_row:=v_row||jsonb_build_object('status','unassigned','reason','CRENEAU_DEJA_COMMENCE');
  else
    select s.reg,s.updated_at into ac from public.aircraft_state s
    where s.active and s.type=f.aircraft_type and s.location=f.dep_airport and s.condition>=60
     and (f.planned_reg is null or s.reg=f.planned_reg)
     and s.since_check>=0 and s.since_check+f.block_min<9000 and s.pending_maint=0 and not s.pending_hard
     and s.updated_at between now()-interval '24 hours' and now()+interval '15 seconds'
     and not(s.reg=any(used_regs))
     and not exists(select 1 from public.aircraft_bookings b where b.reg=s.reg and b.until>now())
     and not exists(select 1 from public.lat_assignments a where a.reg=s.reg and a.state='planned'
       and (a.occupied_until>now() or a.arr_at>=s.updated_at))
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
        and not exists(select 1 from public.lat_assignments a where a.pilot_id=v.pilot_id and a.state='planned' and a.occupied_until>now())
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

revoke all on function public.lat_roster_calendar(jsonb),public.lat_roster_preview(date,date),public.lat_roster_publish(date,date,jsonb),public.lat_roster_read() from public,anon,authenticated;
grant execute on function public.lat_roster_calendar(jsonb),public.lat_roster_preview(date,date),public.lat_roster_publish(date,date,jsonb),public.lat_roster_read() to authenticated;
commit;
