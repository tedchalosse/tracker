-- Test.25 preview. The pilot explicitly chooses a supplementary valid catalogue
-- occurrence. Existing official programme rows and bookings are never rewritten.
begin;
create table if not exists public.lat_late_dispatches(
 departure_date date not null,flight_number text not null,pilot_id uuid not null references public.pilots(id),
 original_dep_utc text not null,confirmed_at timestamptz not null default now(),primary key(departure_date,flight_number),
 foreign key(departure_date,flight_number) references public.lat_auto_occurrences(departure_date,flight_number));
create table if not exists public.lat_parked_confirmations(
 id bigint generated always as identity primary key,reg text not null references public.aircraft_state(reg),location text not null,
 previous_state_at timestamptz not null,confirmed_at timestamptz not null default now(),confirmed_by uuid not null references public.pilots(id));
alter table public.lat_late_dispatches enable row level security;
alter table public.lat_parked_confirmations enable row level security;
revoke all on public.lat_late_dispatches,public.lat_parked_confirmations from public,anon,authenticated;
revoke all on sequence public.lat_parked_confirmations_id_seq from public,anon,authenticated;

-- Do not infer availability from an old location: no active booking, unresolved
-- programme/assignment, or maintenance. Shared by candidate and attestation code.
create or replace function public.lat_late_aircraft_idle(s public.aircraft_state) returns boolean
language sql stable security definer set search_path='' as $$
 select s.active and s.location~'^[A-Z0-9]{4}$' and s.condition>=60 and s.since_check>=0 and s.since_check<9000 and s.pending_maint=0 and not s.pending_hard
 and s.updated_at<=now()+interval '15 seconds'
 and not exists(select 1 from public.aircraft_bookings b where b.reg=s.reg and b.until>now())
 and not exists(select 1 from public.lat_assignments a where a.reg=s.reg and a.state='planned' and (a.occupied_until>now() or a.arr_at>=s.updated_at))
 and not exists(select 1 from public.lat_auto_occurrences a where a.reg=s.reg and (a.occupied_until>now() or a.arr_at>=s.updated_at))
$$;

-- Direction's explicit attestation of the SAME recorded airport, not a move,
-- not a flight report, and not a way to bypass an active reservation or operation.
create or replace function public.lat_late_confirm_parked(p_reg text,p_airport text,p_state_at timestamptz) returns boolean
language plpgsql security definer set search_path='' as $$
declare s public.aircraft_state;
begin
 if not public.lat_assign_direction() then raise exception 'DIRECTION_SEULEMENT' using errcode='42501';end if;
 if p_reg is null or p_reg!~'^[A-Z0-9-]{3,10}$' or p_airport is null or p_airport!~'^[A-Z0-9]{4}$' or p_state_at is null then raise exception 'POSITION_INVALIDE' using errcode='22023';end if;
 if current_setting('transaction_isolation')<>'read committed' then raise exception 'ISOLATION_NON_SUPPORTEE' using errcode='40001';end if;
 lock table public.pilots,public.tracker_pilots,public.aircraft_state,public.aircraft_bookings,public.lat_assignments,public.lat_auto_occurrences,public.lat_parked_confirmations in share row exclusive mode nowait;
 if not public.lat_assign_direction() then raise exception 'DIRECTION_SEULEMENT' using errcode='42501';end if;
 select * into s from public.aircraft_state a where a.reg=p_reg;
 if not found or s.location<>p_airport or s.updated_at<>p_state_at or s.updated_at>=now()-interval '24 hours' or not public.lat_late_aircraft_idle(s) then raise exception 'POSITION_OU_ETAT_MODIFIE' using errcode='40001';end if;
 insert into public.lat_parked_confirmations(reg,location,previous_state_at,confirmed_by) values(s.reg,s.location,s.updated_at,auth.uid());
 update public.aircraft_state set updated_at=now() where reg=s.reg and updated_at=s.updated_at;
 return found;
end $$;

-- A late flight is an extra occurrence for an existing active route/flight,
-- using an explicit future departure slot; do not invent a flight number or
-- use a previously scheduled occurrence of that number on this date.
create or replace function public.lat_late_preview(p_departure text,p_after timestamptz) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare d date:=(now() at time zone 'UTC')::date; me uuid:=auth.uid(); cfg public.lat_auto_settings; dayrow public.lat_auto_days; out_rows jsonb:='[]'; parked jsonb:='[]'; reason text:='NO_COMPATIBLE_DEPARTURE';
begin
 if not public.lat_assign_actor(me) then raise exception 'PILOTE_NON_AUTORISE' using errcode='42501';end if;
 if p_departure is null or p_departure!~'^[A-Z0-9]{4}$' or p_after is null or not isfinite(p_after) or p_after<now()+interval '45 minutes' or (p_after at time zone 'UTC')::date<>d or date_trunc('minute',p_after)<>p_after then raise exception 'CRENEAU_INVALIDE' using errcode='22023';end if;
 select * into cfg from public.lat_auto_settings where singleton;
 if not cfg.enabled or not cfg.auto_assign_enabled then raise exception 'MODE_AUTO_AFFECTATION_NON_AUTORISE' using errcode='42501';end if;
 select * into dayrow from public.lat_auto_days where departure_date=d;
 if not found then return jsonb_build_object('date',d,'departure',p_departure,'after',p_after,'rows',out_rows,'parked',parked,'reason','PROGRAMME_AUTO_NON_GENERE');end if;
 if exists(select 1 from public.aircraft_bookings b where b.user_id=me and b.kind='vol' and b.until>now()) or exists(select 1 from public.lat_assignments a where a.pilot_id=me and a.state='planned' and a.occupied_until>now()) then
  return jsonb_build_object('date',d,'departure',p_departure,'after',p_after,'rows',out_rows,'parked',parked,'reason','PILOTE_DEJA_OCCUPE');end if;
 if not exists(select 1 from public.lat_assign_availability v where v.pilot_id=me and v.active and v.departure=p_departure and v.ends_at>p_after) then
  return jsonb_build_object('date',d,'departure',p_departure,'after',p_after,'rows',out_rows,'parked',parked,'reason','NO_VOLUNTARY_WINDOW');end if;
 if public.lat_assign_direction() then
  select coalesce(jsonb_agg(jsonb_build_object('reg',s.reg,'type',s.type,'location',s.location,'state_at',s.updated_at) order by s.reg),'[]'::jsonb) into parked from public.aircraft_state s
  where s.location=p_departure and s.updated_at<now()-interval '24 hours' and public.lat_late_aircraft_idle(s) and exists(select 1 from public.lat_assign_qualifications q where q.pilot_id=me and q.active and q.aircraft_type=s.type);
 end if;
 -- A single sector per explicit confirmation. Existing assignment rest, duty
 -- length, aircraft utilization and exclusive occupancy constraints remain enforced.
 with candidates as (
 select f.number,f.dep_airport,f.arr_airport,f.aircraft_type as source_type,f.updated_at as source_at,f.dep_utc as original_dep_utc,
  s.reg,s.type,s.location,s.updated_at as state_at,r.updated_at as rule_at,
  v.id as availability_id,q.validated_at as qualification_at,
  g.dep,g.dep-interval '45 minutes' as prep,g.dep+make_interval(mins=>g.block) as arr,
  g.block,turns.turn,g.dep+make_interval(mins=>g.block+turns.turn) as until,
  coalesce(a.rotation,0)+1 as rotation_order,dayrow.generated_at as programme_at,
  abs(extract(epoch from (g.dep-((d+f.dep_utc::time) at time zone 'UTC')))) as difference
 from public.company_flights f
 join public.lat_auto_route_rules r on r.departure=f.dep_airport and r.arrival=f.arr_airport and r.active and (r.aircraft_type=f.aircraft_type or r.block_min is not null)
 join public.aircraft_state s on s.type=r.aircraft_type and s.location=f.dep_airport
 join public.lat_assign_qualifications q on q.pilot_id=me and q.active and q.aircraft_type=s.type
 join public.lat_assign_availability v on v.pilot_id=me and v.active and v.departure=p_departure
 cross join lateral (select greatest(p_after,date_trunc('minute',v.starts_at+interval '45 minutes')+case when date_trunc('minute',v.starts_at+interval '45 minutes')<v.starts_at+interval '45 minutes' then interval '1 minute' else interval '0 minutes' end) as dep,case when f.aircraft_type=s.type then f.block_min else r.block_min end as block) g
 cross join lateral (select greatest(cfg.min_turn,r.turn_min,30+10*ceil(g.block/60.0)::int,case when s.type in('A359','B77W') then 120 else 45 end) as turn) turns
 left join lateral (select max(o.rotation_order) as rotation,count(*) as legs,coalesce(sum(o.block_min),0) as block from public.lat_auto_occurrences o where o.reg=s.reg and o.departure_date=d) a on true
 left join lateral (select count(*) as legs,coalesce(sum(extract(epoch from(pa.arr_at-pa.dep_at))/60),0) as block,min(pa.occupied_from) as first_prep from public.lat_assignments pa where pa.pilot_id=me and pa.state='planned' and pa.departure_date=d) duty on true
 where f.active and f.dep_airport=p_departure and extract(isodow from d)::smallint=any(f.days)
  and f.number~'^LAT[0-9]{2,4}[A-Z]?$'
  and not exists(select 1 from public.company_flights f2 where f2.active and f2.number<>f.number and extract(isodow from d)::smallint=any(f2.days) and regexp_replace(f2.number,'^LAT0+','LAT')=regexp_replace(f.number,'^LAT0+','LAT'))
  and not exists(select 1 from public.lat_auto_occurrences o where o.departure_date=d and regexp_replace(o.flight_number,'^LAT0+','LAT')=regexp_replace(f.number,'^LAT0+','LAT'))
  and not exists(select 1 from public.lat_assignments pa where pa.departure_date=d and regexp_replace(pa.flight_number,'^LAT0+','LAT')=regexp_replace(f.number,'^LAT0+','LAT'))
  and public.lat_late_aircraft_idle(s) and s.updated_at between now()-interval '24 hours' and now()+interval '15 seconds'
  and (g.dep at time zone 'UTC')::date=d and v.starts_at<=g.dep-interval '45 minutes' and v.ends_at>=g.dep+make_interval(mins=>g.block+turns.turn)
  and g.block between 20 and case when s.type in('A359','B77W') and duty.legs=0 then 720 else 480 end
  and duty.legs<4 and duty.block+g.block<=case when s.type in('A359','B77W') and duty.legs=0 then 720 else 480 end
  and g.dep+make_interval(mins=>g.block+30)<=coalesce(duty.first_prep,g.dep-interval '45 minutes')+make_interval(hours=>case when g.block>480 then 14 else 12 end)
  and not exists(select 1 from public.lat_assignments pa where pa.pilot_id=me and pa.state='planned' and pa.departure_date<>d and pa.occupied_until>g.dep-interval '12 hours 45 minutes')
  and a.legs<cfg.max_legs and coalesce(a.rotation,0)<8 and a.block+g.block<=cfg.max_block and s.since_check+g.block<9000 and s.condition-greatest(1,ceil(g.block/60.0))>=60
 order by difference,g.dep,f.number,s.reg,v.id limit 16
 ) select coalesce(jsonb_agg(jsonb_build_object('flight',number,'date',d,'departure',dep_airport,'arrival',arr_airport,'type',type,'source_type',source_type,'source_at',source_at,'original_dep_utc',original_dep_utc,'reg',reg,'initial_location',location,'state_at',state_at,'rule_at',rule_at,'availability_id',availability_id,'qualification_at',qualification_at,'dep_at',dep,'arr_at',arr,'occupied_from',prep,'occupied_until',until,'block_min',block,'turn_min',turn,'rotation_order',rotation_order,'programme_at',programme_at) order by difference,dep,number,reg),'[]'::jsonb) into out_rows from candidates;
 if jsonb_array_length(out_rows)>0 then reason:='AVAILABLE';end if;
 return jsonb_build_object('date',d,'departure',p_departure,'after',p_after,'rows',out_rows,'parked',parked,'reason',reason);
end $$;

create or replace function public.lat_late_confirm(p_departure text,p_after timestamptz,p_expected jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare p jsonb; e jsonb; d date:=(now() at time zone 'UTC')::date; me uuid:=auth.uid();
begin
 if not public.lat_assign_actor(me) then raise exception 'PILOTE_NON_AUTORISE' using errcode='42501';end if;
 if current_setting('transaction_isolation')<>'read committed' then raise exception 'ISOLATION_NON_SUPPORTEE' using errcode='40001';end if;
 if p_expected is null or jsonb_typeof(p_expected)<>'object' or pg_column_size(p_expected)>100000 then raise exception 'APERCU_INVALIDE' using errcode='22023';end if;
 lock table public.company_flights,public.pilots,public.tracker_pilots,public.aircraft_state,public.aircraft_bookings,public.lat_assign_availability,public.lat_assign_qualifications,public.lat_assignments,public.lat_auto_settings,public.lat_auto_route_rules,public.lat_auto_days,public.lat_auto_occurrences,public.lat_late_dispatches in share row exclusive mode nowait;
 p:=public.lat_late_preview(p_departure,p_after);
 select value into e from jsonb_array_elements(p->'rows') where value=p_expected;
 if not found then raise exception 'APERCU_MODIFIE_RECALCULER' using errcode='40001';end if;
 insert into public.lat_auto_occurrences(departure_date,flight_number,departure,arrival,dep_at,arr_at,occupied_from,occupied_until,aircraft_type,source_type,source_at,rule_at,reg,initial_location,initial_state_at,block_min,turn_min,rotation_order)
 values(d,e->>'flight',e->>'departure',e->>'arrival',(e->>'dep_at')::timestamptz,(e->>'arr_at')::timestamptz,(e->>'occupied_from')::timestamptz,(e->>'occupied_until')::timestamptz,e->>'type',e->>'source_type',(e->>'source_at')::timestamptz,(e->>'rule_at')::timestamptz,e->>'reg',e->>'initial_location',(e->>'state_at')::timestamptz,(e->>'block_min')::int,(e->>'turn_min')::int,(e->>'rotation_order')::int);
 insert into public.lat_assignments(flight_number,departure_date,departure,arrival,aircraft_type,dep_at,arr_at,occupied_from,occupied_until,reg,pilot_id,availability_id,state_at,programme_at,qualification_at,state,assigned_by)
 values(e->>'flight',d,e->>'departure',e->>'arrival',e->>'type',(e->>'dep_at')::timestamptz,(e->>'arr_at')::timestamptz,(e->>'occupied_from')::timestamptz,(e->>'occupied_until')::timestamptz,e->>'reg',me,(e->>'availability_id')::bigint,(e->>'state_at')::timestamptz,(e->>'programme_at')::timestamptz,(e->>'qualification_at')::timestamptz,'planned',me);
 update public.lat_auto_days set selected_count=selected_count+1,source_count=greatest(source_count,selected_count+1) where departure_date=d;
 insert into public.lat_late_dispatches(departure_date,flight_number,pilot_id,original_dep_utc) values(d,e->>'flight',me,e->>'original_dep_utc');
 return jsonb_build_object('status','official','flight',e->>'flight','date',d,'reg',e->>'reg','departure',e->>'departure','arrival',e->>'arrival','dep_at',e->>'dep_at','arr_at',e->>'arr_at');
end $$;
revoke all on function public.lat_late_aircraft_idle(public.aircraft_state),public.lat_late_confirm_parked(text,text,timestamptz),public.lat_late_preview(text,timestamptz),public.lat_late_confirm(text,timestamptz,jsonb) from public,anon,authenticated;
grant execute on function public.lat_late_confirm_parked(text,text,timestamptz),public.lat_late_preview(text,timestamptz),public.lat_late_confirm(text,timestamptz,jsonb) to authenticated;
commit;
