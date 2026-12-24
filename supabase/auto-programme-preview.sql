-- PROTOTYPE Test.20 ONLY. Never apply to production without separate approval.
-- Requires assignment-preview.sql (.19). Original company_flights remains unchanged.
begin;
create extension if not exists btree_gist;
create table if not exists public.lat_auto_settings(
 singleton boolean primary key default true check(singleton),
 enabled boolean not null default false,
 max_legs integer not null default 4 check(max_legs between 1 and 8),
 max_block integer not null default 720 check(max_block between 60 and 1320),
 min_turn integer not null default 45 check(min_turn between 45 and 360),
 updated_at timestamptz not null default now(),updated_by uuid references public.pilots(id) on delete set null
);
alter table public.lat_auto_settings add column if not exists auto_assign_enabled boolean not null default false;
insert into public.lat_auto_settings(singleton) values(true) on conflict do nothing;
create table if not exists public.lat_auto_route_rules(
 departure text not null check(departure ~ '^[A-Z0-9]{4}$'),
 arrival text not null check(arrival ~ '^[A-Z0-9]{4}$' and arrival<>departure),
 aircraft_type text not null check(aircraft_type in ('A319','A320','A321','A359','B738','B38M','B77W')),
 block_min integer check(block_min between 20 and 1200),
 turn_min integer not null check(turn_min between 45 and 360),
 active boolean not null default true,
 updated_at timestamptz not null default now(),validated_by uuid references public.pilots(id) on delete set null,
 primary key(departure,arrival,aircraft_type)
);
create table if not exists public.lat_auto_days(
 departure_date date primary key,generated_at timestamptz not null default now(),generated_by uuid references public.pilots(id) on delete set null,
 selected_count integer not null check(selected_count>=0),
 source_count integer not null check(source_count>=selected_count),
 ready_aircraft integer not null check(ready_aircraft>=0),
 settings_snapshot jsonb not null
);
create table if not exists public.lat_auto_occurrences(
 departure_date date not null references public.lat_auto_days(departure_date),
 flight_number text not null check(flight_number ~ '^LAT[0-9]{2,4}[A-Z]?$'),
 departure text not null check(departure ~ '^[A-Z0-9]{4}$'),
 arrival text not null check(arrival ~ '^[A-Z0-9]{4}$' and arrival<>departure),
 dep_at timestamptz not null, arr_at timestamptz not null,
 occupied_from timestamptz not null, occupied_until timestamptz not null,
 aircraft_type text not null check(aircraft_type in ('A319','A320','A321','A359','B738','B38M','B77W')),
 source_type text not null, source_at timestamptz not null, rule_at timestamptz not null,
 reg text not null references public.aircraft_state(reg),
 initial_location text not null, initial_state_at timestamptz not null,
 block_min integer not null check(block_min between 20 and 1200),turn_min integer not null check(turn_min>=45),
 rotation_order integer not null check(rotation_order between 1 and 8),
 primary key(departure_date,flight_number),
 unique(departure_date,reg,rotation_order),
 check(isfinite(dep_at) and isfinite(arr_at) and (dep_at at time zone 'UTC')::date=departure_date
  and arr_at=dep_at+make_interval(mins=>block_min)
  and occupied_from=dep_at-interval '45 minutes' and occupied_until=arr_at+make_interval(mins=>turn_min)),
 exclude using gist(reg with =,tstzrange(occupied_from,occupied_until,'[)') with &&)
);
create unique index if not exists lat_auto_occurrence_alias on public.lat_auto_occurrences
(departure_date,(regexp_replace(flight_number,'^LAT0+','LAT')));
alter table public.lat_auto_settings enable row level security;
alter table public.lat_auto_route_rules enable row level security;
alter table public.lat_auto_days enable row level security;
alter table public.lat_auto_occurrences enable row level security;
revoke all on public.lat_auto_settings,public.lat_auto_route_rules,public.lat_auto_days,public.lat_auto_occurrences from public,anon,authenticated;

create or replace function public.lat_auto_set_rule(p_dep text,p_arr text,p_type text,p_block integer,p_turn integer,p_active boolean) returns boolean
language plpgsql security definer set search_path='' as $$
begin
 if not public.lat_assign_direction() then raise exception 'DIRECTION_SEULEMENT' using errcode='42501';end if;
 if p_dep is null or p_arr is null or p_dep !~ '^[A-Z0-9]{4}$' or p_arr !~ '^[A-Z0-9]{4}$'
   or p_type is null or p_type not in ('A319','A320','A321','A359','B738','B38M','B77W')
   or p_turn is null or p_turn not between 45 and 360 or p_active is null
   or (p_block is not null and p_block not between 20 and 1200) then raise exception 'REGLE_INVALIDE' using errcode='22023';end if;
 -- A new rule cannot invent a route. A different model needs an explicit validated time.
 if p_active and not exists(select 1 from public.company_flights f where f.active and f.dep_airport=p_dep and f.arr_airport=p_arr
       and (f.aircraft_type=p_type or p_block is not null)) then raise exception 'ROUTE_OU_DUREE_NON_VALIDEE' using errcode='22023';end if;
 insert into public.lat_auto_route_rules(departure,arrival,aircraft_type,block_min,turn_min,active,validated_by)
 values(p_dep,p_arr,p_type,p_block,p_turn,p_active,auth.uid())
 on conflict(departure,arrival,aircraft_type) do update set block_min=excluded.block_min,turn_min=excluded.turn_min,active=excluded.active,
 updated_at=now(),validated_by=excluded.validated_by;
 return true;
end $$;
create or replace function public.lat_auto_set_limits(p_max_legs integer,p_max_block integer,p_min_turn integer) returns boolean
language plpgsql security definer set search_path='' as $$
begin
 if not public.lat_assign_direction() then raise exception 'DIRECTION_SEULEMENT' using errcode='42501';end if;
 if p_max_legs is null or p_max_legs not between 1 and 8 or p_max_block is null or p_max_block not between 60 and 1320 or p_min_turn is null or p_min_turn not between 45 and 360
 then raise exception 'LIMITES_INVALIDES' using errcode='22023';end if;
 update public.lat_auto_settings set max_legs=p_max_legs,max_block=p_max_block,min_turn=p_min_turn,updated_at=now(),updated_by=auth.uid() where singleton;
 return true;
end $$;
create or replace function public.lat_auto_disable() returns boolean
language plpgsql security definer set search_path='' as $$
begin
 if not public.lat_assign_direction() then raise exception 'DIRECTION_SEULEMENT' using errcode='42501';end if;
 update public.lat_auto_settings set enabled=false,auto_assign_enabled=false,updated_at=now(),updated_by=auth.uid() where singleton;
 -- Official dates already generated are immutable. Only future automatic generation stops.
 return true;
end $$;

create or replace function public.lat_auto_set_assign_mode(p_enabled boolean) returns boolean
language plpgsql security definer set search_path='' as $$
begin
 if not public.lat_assign_direction() then raise exception 'DIRECTION_SEULEMENT' using errcode='42501';end if;
 if p_enabled is null then raise exception 'MODE_AUTO_INVALIDE' using errcode='22023';end if;
 -- A single row update makes the dependency atomic with disable/confirm.
 update public.lat_auto_settings set auto_assign_enabled=p_enabled,updated_at=now(),updated_by=auth.uid()
 where singleton and (not p_enabled or enabled);
 if not found then raise exception 'MODE_AUTO_NON_AUTORISE' using errcode='42501';end if;
 return true;
end $$;

-- Existing template modifications never alter an official dated occurrence.
-- They only make a planned occurrence ineligible for a future assignment pending review.
create or replace function public.lat_auto_source_valid(a public.lat_auto_occurrences) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.company_flights f join public.lat_auto_route_rules r
   on r.departure=a.departure and r.arrival=a.arrival and r.aircraft_type=a.aircraft_type
   where f.number=a.flight_number and f.active and f.updated_at=a.source_at
   and f.dep_airport=a.departure and f.arr_airport=a.arrival
   and extract(isodow from a.departure_date)::smallint=any(f.days) and r.active and r.updated_at=a.rule_at)
$$;
create or replace function public.lat_auto_effective_rows(p_day date)
returns table(number text,dep_airport text,arr_airport text,dep_utc text,block_min integer,aircraft_type text,
 updated_at timestamptz,planned_reg text,source_valid boolean,turn_min integer,rotation_order integer)
language plpgsql stable security definer set search_path='' as $$
begin
 if exists(select 1 from public.lat_auto_days d where d.departure_date=p_day) then
  return query select a.flight_number,a.departure,a.arrival,to_char(a.dep_at at time zone 'UTC','HH24:MI'),a.block_min,a.aircraft_type,
    d.generated_at,a.reg,public.lat_auto_source_valid(a),a.turn_min,a.rotation_order
   from public.lat_auto_occurrences a join public.lat_auto_days d using(departure_date) where a.departure_date=p_day;
 elsif not (select enabled from public.lat_auto_settings where singleton) then
  return query select f.number,f.dep_airport,f.arr_airport,f.dep_utc,f.block_min,f.aircraft_type,f.updated_at,null::text,true,null::integer,null::integer
   from public.company_flights f where f.active and extract(isodow from p_day)::smallint=any(f.days);
 end if;
 -- Auto mode enabled but no official date: deliberately empty, never 194-template fallback.
end $$;
create or replace function public.lat_auto_program(p_day date) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare v_source text; v_enabled boolean; v_assign_enabled boolean; v_today date:=(now() at time zone 'UTC')::date; v_rows jsonb;
begin
 if not public.lat_assign_actor(auth.uid()) then raise exception 'PILOTE_NON_AUTORISE' using errcode='42501';end if;
 if p_day is null or p_day<v_today-1 or p_day>v_today+1 then raise exception 'DATE_UTC_INVALIDE' using errcode='22023';end if;
 select enabled,auto_assign_enabled into v_enabled,v_assign_enabled from public.lat_auto_settings where singleton;
 v_source:=case when exists(select 1 from public.lat_auto_days d where d.departure_date=p_day) then 'auto_official'
  when v_enabled then 'auto_not_generated' else 'manual_catalogue' end;
 select coalesce(jsonb_agg(jsonb_build_object('flight',x.number,'date',p_day,'departure',x.dep_airport,'arrival',x.arr_airport,'type',x.aircraft_type,'block_min',x.block_min,
  'dep_at',(p_day+x.dep_utc::time) at time zone 'UTC','arr_at',((p_day+x.dep_utc::time) at time zone 'UTC')+make_interval(mins=>x.block_min),
  'reg',x.planned_reg,'review',not x.source_valid,'turn_min',x.turn_min,'rotation_order',x.rotation_order,'status','planned') order by x.dep_utc,x.number),'[]'::jsonb)
 into v_rows from public.lat_auto_effective_rows(p_day) x;
 return jsonb_build_object('date',p_day,'source',v_source,'enabled',v_enabled,'auto_assign_enabled',v_assign_enabled,'rows',v_rows,'generated_at',now());
end $$;
create or replace function public.lat_auto_portal() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare cfg public.lat_auto_settings; v_today date:=(now() at time zone 'UTC')::date;
begin
 if not public.lat_assign_direction() then raise exception 'DIRECTION_SEULEMENT' using errcode='42501';end if;
 select * into cfg from public.lat_auto_settings where singleton;
 return jsonb_build_object('enabled',cfg.enabled,'auto_assign_enabled',cfg.auto_assign_enabled,'limits',jsonb_build_object('max_legs',cfg.max_legs,'max_block',cfg.max_block,'min_turn',cfg.min_turn),
 'routes',coalesce((select jsonb_agg(jsonb_build_object('departure',a.dep_airport,'arrival',a.arr_airport,'templates',a.templates,'types',a.types) order by a.dep_airport,a.arr_airport)
 from(select dep_airport,arr_airport,count(*) templates,array_agg(distinct aircraft_type order by aircraft_type) types from public.company_flights where active group by dep_airport,arr_airport)a),'[]'::jsonb),
 'rules',coalesce((select jsonb_agg(jsonb_build_object('departure',r.departure,'arrival',r.arrival,'type',r.aircraft_type,'block_min',r.block_min,'turn_min',r.turn_min,'active',r.active)
 order by r.departure,r.arrival,r.aircraft_type) from public.lat_auto_route_rules r),'[]'::jsonb),
 'today',public.lat_auto_program(v_today),'tomorrow',public.lat_auto_program(v_today+1));
end $$;

-- Greedy deterministic capacity allocation of REAL template occurrences.
-- Later legs are planned rotations only: never write hangar location or actuals.
create or replace function public.lat_auto_preview(p_day date) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
 cfg public.lat_auto_settings; existing public.lat_auto_days; v_today date:=(now() at time zone 'UTC')::date;
 f record; ac record; v_states jsonb:='{}'; v_rows jsonb:='[]'; v_row jsonb;
 v_dep timestamptz; v_arr timestamptz; v_begin timestamptz; v_end timestamptz; v_block integer;v_turn integer;
 v_ready integer:=0; v_selected integer:=0; v_source integer:=0; v_limits jsonb;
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
  v_dep:=(p_day+f.dep_utc::time) at time zone 'UTC';v_begin:=v_dep-interval '45 minutes';
  v_row:=jsonb_build_object('flight',f.number,'date',p_day,'departure',f.dep_airport,'arrival',f.arr_airport,'type',f.aircraft_type,'source_type',f.aircraft_type,
   'block_min',f.block_min,'dep_at',v_dep,'arr_at',v_dep+make_interval(mins=>f.block_min),'source_at',f.updated_at);
  if exists(select 1 from public.company_flights f2 where f2.active and f2.number<>f.number and extract(isodow from p_day)::smallint=any(f2.days)
     and regexp_replace(f2.number,'^LAT0+','LAT')=regexp_replace(f.number,'^LAT0+','LAT')) then
    v_row:=v_row||jsonb_build_object('status','unassigned','reason','PROGRAMME_AMBIGU');
  elsif v_begin<=now() then v_row:=v_row||jsonb_build_object('status','unassigned','reason','CRENEAU_DEJA_COMMENCE');
  elsif not exists(select 1 from public.lat_auto_route_rules r where r.departure=f.dep_airport and r.arrival=f.arr_airport and r.active and (r.aircraft_type=f.aircraft_type or r.block_min is not null)) then
    v_row:=v_row||jsonb_build_object('status','unassigned','reason','REGLE_MODELE_NON_VALIDEE');
  else
    select s.key reg,s.value st,r.updated_at rule_at,r.turn_min,
      case when r.aircraft_type=f.aircraft_type then f.block_min else r.block_min end block_min
    into ac from jsonb_each(v_states) s join public.lat_auto_route_rules r
      on r.departure=f.dep_airport and r.arrival=f.arr_airport and r.aircraft_type=s.value->>'type' and r.active
    where s.value->>'location'=f.dep_airport and (s.value->>'ready_at')::timestamptz<=v_begin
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

create or replace function public.lat_auto_confirm(p_day date,p_expected jsonb,p_enable boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare p jsonb; e jsonb; cfg public.lat_auto_settings;
begin
 if not public.lat_assign_direction() then raise exception 'DIRECTION_SEULEMENT' using errcode='42501';end if;
 if current_setting('transaction_isolation')<>'read committed' then raise exception 'ISOLATION_NON_SUPPORTEE' using errcode='40001';end if;
 if p_enable is null or p_expected is null or pg_column_size(p_expected)>2000000 then raise exception 'APERCU_INVALIDE' using errcode='22023';end if;
 lock table public.company_flights,public.pilots,public.tracker_pilots,public.aircraft_state,public.aircraft_bookings,public.lat_assignments,
 public.lat_auto_settings,public.lat_auto_route_rules,public.lat_auto_days,public.lat_auto_occurrences in share row exclusive mode nowait;
 if not public.lat_assign_direction() then raise exception 'DIRECTION_SEULEMENT' using errcode='42501';end if;
 select * into cfg from public.lat_auto_settings where singleton;
 p:=public.lat_auto_preview(p_day);
 if p is distinct from p_expected then raise exception 'APERCU_MODIFIE_RECALCULER' using errcode='40001';end if;
 if p->>'status'='official' then return jsonb_build_object('status','official','date',p_day,'count',(p->>'selected_count')::int,'already',true);end if;
 if p->>'status'<>'preview' then raise exception 'PROGRAMME_BLOQUE' using errcode='22023';end if;
 -- First activation cannot erase the visible manual programme by silently committing an empty day.
 if not cfg.enabled and (p->>'selected_count')::int=0 then raise exception 'AUCUNE_CAPACITE_VALIDEE' using errcode='22023';end if;
 insert into public.lat_auto_days(departure_date,generated_by,selected_count,source_count,ready_aircraft,settings_snapshot)
 values(p_day,auth.uid(),(p->>'selected_count')::int,(p->>'source_count')::int,(p->>'ready_aircraft')::int,p->'limits');
 for e in select value from jsonb_array_elements(p->'rows') where value->>'status'='candidate' loop
  insert into public.lat_auto_occurrences(departure_date,flight_number,departure,arrival,dep_at,arr_at,occupied_from,occupied_until,
   aircraft_type,source_type,source_at,rule_at,reg,initial_location,initial_state_at,block_min,turn_min,rotation_order)
  values(p_day,e->>'flight',e->>'departure',e->>'arrival',(e->>'dep_at')::timestamptz,(e->>'arr_at')::timestamptz,
   (e->>'occupied_from')::timestamptz,(e->>'occupied_until')::timestamptz,e->>'type',e->>'source_type',(e->>'source_at')::timestamptz,
   (e->>'rule_at')::timestamptz,e->>'reg',e->>'initial_location',(e->>'state_at')::timestamptz,(e->>'block_min')::int,(e->>'turn_min')::int,(e->>'rotation_order')::int);
 end loop;
 if p_enable and not cfg.enabled then update public.lat_auto_settings set enabled=true,updated_at=now(),updated_by=auth.uid() where singleton;end if;
 return jsonb_build_object('status','official','date',p_day,'count',(p->>'selected_count')::int,'already',false);
end $$;
create or replace function public.lat_auto_generate(p_day date) returns jsonb
language plpgsql security definer set search_path='' as $$
declare p jsonb;
begin
 if not public.lat_assign_direction() or not (select enabled from public.lat_auto_settings where singleton) then raise exception 'MODE_AUTO_NON_AUTORISE' using errcode='42501';end if;
 p:=public.lat_auto_preview(p_day);
 return public.lat_auto_confirm(p_day,p,false);
end $$;
-- Defence for legacy clients: only official rows can be assigned on a committed day.
-- Refuse assignments while auto mode is enabled but today's official day is not generated.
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
 end if;
 return new;
end $$;
drop trigger if exists lat_auto_assignment_guard on public.lat_assignments;
create trigger lat_auto_assignment_guard before insert or update on public.lat_assignments for each row execute function public.lat_auto_assignment_guard();
-- .19 assignment RPCs now consult the same dated official programme. No pilot opt-in or qualification behavior changes.
create or replace function public.lat_assign_review(a public.lat_assignments) returns boolean
language sql stable security definer set search_path='' as $$
 select a.state='planned' and (
  not public.lat_assign_actor(a.pilot_id)
  or not exists(select 1 from public.lat_assign_availability v where v.id=a.availability_id and v.pilot_id=a.pilot_id and v.active
    and v.departure=a.departure and v.starts_at<=a.occupied_from and v.ends_at>=a.occupied_until)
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
 v_rows jsonb:='[]'; v_row jsonb; used_regs text[]:='{}'; used_pilots uuid[]:='{}';
begin
 if not public.lat_assign_direction() then raise exception 'DIRECTION_SEULEMENT' using errcode='42501';end if;
 if p_day is null or p_day<v_today or p_day>v_today+1 then raise exception 'DATE_UTC_INVALIDE' using errcode='22023';end if;
 if (select count(*) from public.lat_auto_effective_rows(p_day))>1000 then
    raise exception 'PROGRAMME_TROP_VOLUMINEUX' using errcode='22023';end if;
 for f in select * from public.lat_auto_effective_rows(p_day) order by dep_utc,number loop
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
        and v.departure=f.dep_airport and v.starts_at<=v_begin and v.ends_at>=v_end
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
create or replace function public.lat_assign_commit(p_day date,p_expected jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare plan jsonb; e jsonb; v_pilot uuid; n integer:=0;
begin
 if not public.lat_assign_direction() then raise exception 'DIRECTION_SEULEMENT' using errcode='42501';end if;
 if current_setting('transaction_isolation')<>'read committed' then raise exception 'ISOLATION_NON_SUPPORTEE' using errcode='40001';end if;
 if p_expected is null or pg_column_size(p_expected)>2000000 then raise exception 'APERCU_INVALIDE' using errcode='22023';end if;
 lock table public.company_flights,public.pilots,public.tracker_pilots,public.aircraft_state,public.aircraft_bookings,
  public.lat_assign_availability,public.lat_assign_qualifications,public.lat_assignments,
 public.lat_auto_settings,public.lat_auto_route_rules,public.lat_auto_days,public.lat_auto_occurrences in share row exclusive mode nowait;
 if not public.lat_assign_direction() then raise exception 'DIRECTION_SEULEMENT' using errcode='42501';end if;
 plan:=public.lat_assign_preview(p_day);
 if plan is distinct from p_expected then raise exception 'APERCU_MODIFIE_RECALCULER' using errcode='40001';end if;
 for e in select value from jsonb_array_elements(plan->'rows') where value->>'status'='candidate' loop
  select t.pilot_id into strict v_pilot from public.tracker_pilots t where public.lat_assign_matricule(t.pilot_id)=e->>'pilot';
  insert into public.lat_assignments(flight_number,departure_date,departure,arrival,aircraft_type,dep_at,arr_at,occupied_from,occupied_until,
   reg,pilot_id,availability_id,state_at,programme_at,qualification_at,state,assigned_by)
  values(e->>'flight',p_day,e->>'departure',e->>'arrival',e->>'type',(e->>'dep_at')::timestamptz,(e->>'arr_at')::timestamptz,
   (e->>'occupied_from')::timestamptz,(e->>'occupied_until')::timestamptz,e->>'reg',v_pilot,(e->>'availability_id')::bigint,
   (e->>'state_at')::timestamptz,(e->>'programme_at')::timestamptz,(e->>'qualification_at')::timestamptz,'planned',auth.uid())
  on conflict(flight_number,departure_date) do update set departure=excluded.departure,arrival=excluded.arrival,aircraft_type=excluded.aircraft_type,
   dep_at=excluded.dep_at,arr_at=excluded.arr_at,occupied_from=excluded.occupied_from,occupied_until=excluded.occupied_until,
   reg=excluded.reg,pilot_id=excluded.pilot_id,availability_id=excluded.availability_id,state_at=excluded.state_at,
   programme_at=excluded.programme_at,qualification_at=excluded.qualification_at,state='planned',assigned_at=now(),assigned_by=auth.uid(),released_at=null
  where public.lat_assignments.state='released';
  if not found then raise exception 'APERCU_MODIFIE_RECALCULER' using errcode='40001';end if;
  n:=n+1;
 end loop;
 return jsonb_build_object('assigned',n,'date',p_day,'status','planned');
end $$;
-- Explicit second opt-in: auto-assign only volunteers qualifying for the current actual
-- aircraft/position, and never reserve or move it. Each call is safe and idempotent.
create or replace function public.lat_auto_assign_day(p_day date) returns jsonb
language plpgsql security definer set search_path='' as $$
declare p jsonb;
begin
 if not public.lat_assign_direction() then raise exception 'DIRECTION_SEULEMENT' using errcode='42501';end if;
 if current_setting('transaction_isolation')<>'read committed' then raise exception 'ISOLATION_NON_SUPPORTEE' using errcode='40001';end if;
 lock table public.company_flights,public.pilots,public.tracker_pilots,public.aircraft_state,public.aircraft_bookings,
 public.lat_assign_availability,public.lat_assign_qualifications,public.lat_assignments,
 public.lat_auto_settings,public.lat_auto_route_rules,public.lat_auto_days,public.lat_auto_occurrences in share row exclusive mode nowait;
 if not public.lat_assign_direction() or not (select enabled and auto_assign_enabled from public.lat_auto_settings where singleton) then raise exception 'MODE_AUTO_AFFECTATION_NON_AUTORISE' using errcode='42501';end if;
 if not exists(select 1 from public.lat_auto_days d where d.departure_date=p_day) then raise exception 'PROGRAMME_AUTO_NON_GENERE' using errcode='22023';end if;
 p:=public.lat_assign_preview(p_day);
 return public.lat_assign_commit(p_day,p);
end $$;
-- Permissions: no raw tables, no internal effective/review/trigger functions exposed.
revoke all on function public.lat_auto_source_valid(public.lat_auto_occurrences),public.lat_auto_effective_rows(date),public.lat_auto_assignment_guard() from public,anon,authenticated;
revoke all on function public.lat_auto_set_rule(text,text,text,integer,integer,boolean),public.lat_auto_set_limits(integer,integer,integer),public.lat_auto_disable(),
 public.lat_auto_program(date),public.lat_auto_portal(),public.lat_auto_preview(date),public.lat_auto_confirm(date,jsonb,boolean),public.lat_auto_generate(date),public.lat_auto_set_assign_mode(boolean),public.lat_auto_assign_day(date) from public,anon,authenticated;
grant execute on function public.lat_auto_set_rule(text,text,text,integer,integer,boolean),public.lat_auto_set_limits(integer,integer,integer),public.lat_auto_disable(),
 public.lat_auto_program(date),public.lat_auto_portal(),public.lat_auto_preview(date),public.lat_auto_confirm(date,jsonb,boolean),public.lat_auto_generate(date),public.lat_auto_set_assign_mode(boolean),public.lat_auto_assign_day(date) to authenticated;
commit;