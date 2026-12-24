begin;
-- Test.26: reuse the same voluntary duty after a flight actually completed.
-- The hangar journal must prove the same pilot, aircraft, flight and airports.
-- A future programme, elapsed scheduled time or a manually updated position is
-- not evidence that the pilot actually flew the sector.
create or replace function public.lat_late_service_log(a public.lat_assignments) returns bigint
language sql stable security definer set search_path='' as $$
 select l.id from public.aircraft_log l
 where l.kind='vol' and l.user_id=a.pilot_id and l.reg=a.reg and l.dep=a.departure and l.arr=a.arrival
 and regexp_replace(upper(btrim(l.callsign)),'^LAT0+','LAT')=regexp_replace(a.flight_number,'^LAT0+','LAT')
 and l.minutes>0 and l.at>=a.dep_at and l.at<=now()+interval '15 seconds'
 order by l.id desc limit 1
$$;
create or replace function public.lat_late_service_position(a public.lat_assignments,s public.aircraft_state) returns boolean
language sql stable security definer set search_path='' as $$
 select coalesce(s.reg=a.reg and s.location=a.arrival and exists(select 1 from public.aircraft_log l
 where l.id=public.lat_late_service_log(a) and s.updated_at>=l.at and s.updated_at<=now()+interval '15 seconds'
 and not exists(select 1 from public.aircraft_log newer where newer.reg=s.reg and newer.kind in('vol','direction') and newer.id>l.id)),false)
$$;
create or replace function public.lat_late_service_idle(s public.aircraft_state,a public.lat_assignments) returns boolean
language sql stable security definer set search_path='' as $$
 select public.lat_late_service_position(a,s) and a.occupied_until<=now()
 and s.active and s.condition>=60 and s.since_check>=0 and s.since_check<9000 and s.pending_maint=0 and not s.pending_hard
 and s.updated_at between now()-interval '24 hours' and now()+interval '15 seconds'
 and not exists(select 1 from public.aircraft_bookings b where b.reg=s.reg and b.until>now())
 and not exists(select 1 from public.lat_assignments x where x.reg=s.reg and x.state='planned' and (x.occupied_until>now() or x.arr_at>=s.updated_at) and not (x.flight_number=a.flight_number and x.departure_date=a.departure_date))
 and not exists(select 1 from public.lat_auto_occurrences x where x.reg=s.reg and (x.occupied_until>now() or x.arr_at>=s.updated_at) and not (x.flight_number=a.flight_number and x.departure_date=a.departure_date))
$$;
revoke all on function public.lat_late_service_log(public.lat_assignments),public.lat_late_service_position(public.lat_assignments,public.aircraft_state),public.lat_late_service_idle(public.aircraft_state,public.lat_assignments) from public,anon,authenticated;

create or replace function public.lat_roster_origin(v public.lat_assign_availability,p_reg text,p_dep text,p_day date,p_prep timestamptz) returns boolean
language sql stable security definer set search_path='' as $$
 select v.departure=p_dep or exists(select 1 from public.lat_assignments prev
  join public.aircraft_state s on s.reg=prev.reg
  where prev.pilot_id=v.pilot_id and prev.availability_id=v.id and prev.reg=p_reg and prev.departure_date=p_day and prev.state='planned'
   and prev.arrival=p_dep and prev.occupied_until<=p_prep and prev.occupied_until<=now()
   and s.location=p_dep and s.updated_at<=now()+interval '15 seconds' and (s.updated_at>prev.arr_at or public.lat_late_service_position(prev,s)))
$$;
create or replace function public.lat_late_preview(p_departure text,p_after timestamptz) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare d date:=(now() at time zone 'UTC')::date; me uuid:=auth.uid(); cfg public.lat_auto_settings; dayrow public.lat_auto_days; out_rows jsonb:='[]'; parked jsonb:='[]'; reason text:='NO_COMPATIBLE_DEPARTURE';
 prior public.lat_assignments; service_slot public.lat_assign_availability; plane public.aircraft_state; origin text:=p_departure; continuing boolean:=false; ready_at timestamptz;
begin
 if not public.lat_assign_actor(me) then raise exception 'PILOTE_NON_AUTORISE' using errcode='42501';end if;
 if p_departure is null or p_departure!~'^[A-Z0-9]{4}$' or p_after is null or not isfinite(p_after) or p_after<now()+interval '45 minutes' or (p_after at time zone 'UTC')::date<>d or date_trunc('minute',p_after)<>p_after then raise exception 'CRENEAU_INVALIDE' using errcode='22023';end if;
 select * into cfg from public.lat_auto_settings where singleton;
 if not cfg.enabled or not cfg.auto_assign_enabled then raise exception 'MODE_AUTO_AFFECTATION_NON_AUTORISE' using errcode='42501';end if;
 select * into dayrow from public.lat_auto_days where departure_date=d;
 if not found then return jsonb_build_object('date',d,'departure',p_departure,'after',p_after,'rows',out_rows,'parked',parked,'reason','PROGRAMME_AUTO_NON_GENERE');end if;
 -- Only the latest official planned sector can establish the next origin.
 -- An unfinished sector, unavailable aircraft or unknown arrival must never
 -- silently fall back to the original base.
 select a.* into prior from public.lat_assignments a where a.pilot_id=me and a.state='planned' and a.departure_date=d order by a.dep_at desc,a.flight_number desc limit 1;
 if found then
  select s.* into plane from public.aircraft_state s where s.reg=prior.reg;
  if not found or not public.lat_late_service_position(prior,plane) then
   return jsonb_build_object('date',d,'departure',p_departure,'after',p_after,'rows',out_rows,'parked',parked,'reason',case when prior.occupied_until>now() then 'PILOTE_DEJA_OCCUPE' else 'ARRIVEE_NON_CONFIRMEE' end);end if;
  select v.* into service_slot from public.lat_assign_availability v where v.id=prior.availability_id and v.pilot_id=me and v.active and v.ends_at>p_after;
  origin:=prior.arrival;continuing:=true;
  if not found then return jsonb_build_object('date',d,'departure',origin,'after',p_after,'rows',out_rows,'parked',parked,'continuation',true,'reason','SERVICE_TERMINE');end if;
  select greatest(prior.occupied_until,coalesce(max(b.until),prior.occupied_until)) into ready_at from public.aircraft_bookings b where b.reg=prior.reg and b.until>now();
  if not public.lat_late_service_idle(plane,prior) then
   return jsonb_build_object('date',d,'departure',origin,'after',p_after,'rows',out_rows,'parked',parked,'continuation',true,'service_reg',prior.reg,'service_end',service_slot.ends_at,'ready_at',ready_at,'reason',case when ready_at>now() then 'SERVICE_ESCALE' else 'AVION_NON_CONFIRME' end);end if;
 elsif not exists(select 1 from public.lat_assign_availability v where v.pilot_id=me and v.active and v.departure=p_departure and v.ends_at>p_after) then
  return jsonb_build_object('date',d,'departure',p_departure,'after',p_after,'rows',out_rows,'parked',parked,'reason','NO_VOLUNTARY_WINDOW');
 end if;
 if exists(select 1 from public.aircraft_bookings b where b.user_id=me and b.kind='vol' and b.until>now()) or exists(select 1 from public.lat_assignments a where a.pilot_id=me and a.state='planned' and a.occupied_until>now()) then
  return jsonb_build_object('date',d,'departure',origin,'after',p_after,'rows',out_rows,'parked',parked,'reason','PILOTE_DEJA_OCCUPE');end if;
 if not continuing and public.lat_assign_direction() then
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
  abs(extract(epoch from (g.dep-((d+f.dep_utc::time) at time zone 'UTC')))) as difference, (continuing and f.arr_airport=service_slot.departure) as return_to_base
 from public.company_flights f
 join public.lat_auto_route_rules r on r.departure=f.dep_airport and r.arrival=f.arr_airport and r.active and (r.aircraft_type=f.aircraft_type or r.block_min is not null)
 join public.aircraft_state s on s.type=r.aircraft_type and s.location=f.dep_airport
 join public.lat_assign_qualifications q on q.pilot_id=me and q.active and q.aircraft_type=s.type
 join public.lat_assign_availability v on v.pilot_id=me and v.active and (case when continuing then v.id=service_slot.id else v.departure=p_departure end)
 cross join lateral (select greatest(p_after,date_trunc('minute',v.starts_at+interval '45 minutes')+case when date_trunc('minute',v.starts_at+interval '45 minutes')<v.starts_at+interval '45 minutes' then interval '1 minute' else interval '0 minutes' end) as dep,case when f.aircraft_type=s.type then f.block_min else r.block_min end as block) g
 cross join lateral (select greatest(cfg.min_turn,r.turn_min,30+10*ceil(g.block/60.0)::int,case when s.type in('A359','B77W') then 120 else 45 end) as turn) turns
 left join lateral (select max(o.rotation_order) as rotation,count(*) as legs,coalesce(sum(o.block_min),0) as block from public.lat_auto_occurrences o where o.reg=s.reg and o.departure_date=d) a on true
 left join lateral (select count(*) as legs,coalesce(sum(extract(epoch from(pa.arr_at-pa.dep_at))/60),0) as block,min(pa.occupied_from) as first_prep from public.lat_assignments pa where pa.pilot_id=me and pa.state='planned' and pa.departure_date=d) duty on true
 where f.active and f.dep_airport=origin and extract(isodow from d)::smallint=any(f.days)
  and f.number~'^LAT[0-9]{2,4}[A-Z]?$'
  and not exists(select 1 from public.company_flights f2 where f2.active and f2.number<>f.number and extract(isodow from d)::smallint=any(f2.days) and regexp_replace(f2.number,'^LAT0+','LAT')=regexp_replace(f.number,'^LAT0+','LAT'))
  and not exists(select 1 from public.lat_auto_occurrences o where o.departure_date=d and regexp_replace(o.flight_number,'^LAT0+','LAT')=regexp_replace(f.number,'^LAT0+','LAT'))
  and not exists(select 1 from public.lat_assignments pa where pa.departure_date=d and regexp_replace(pa.flight_number,'^LAT0+','LAT')=regexp_replace(f.number,'^LAT0+','LAT'))
  and (case when continuing then s.reg=prior.reg and public.lat_late_service_idle(s,prior) else public.lat_late_aircraft_idle(s) end) and s.updated_at between now()-interval '24 hours' and now()+interval '15 seconds'
  and (g.dep at time zone 'UTC')::date=d and v.starts_at<=g.dep-interval '45 minutes' and v.ends_at>=g.dep+make_interval(mins=>g.block+turns.turn)
  and g.block between 20 and case when s.type in('A359','B77W') and duty.legs=0 then 720 else 480 end
  and duty.legs<4 and duty.block+g.block<=case when s.type in('A359','B77W') and duty.legs=0 then 720 else 480 end
  and g.dep+make_interval(mins=>g.block+30)<=coalesce(duty.first_prep,g.dep-interval '45 minutes')+make_interval(hours=>case when g.block>480 then 14 else 12 end)
  and not exists(select 1 from public.lat_assignments pa where pa.pilot_id=me and pa.state='planned' and pa.departure_date<>d and pa.occupied_until>g.dep-interval '12 hours 45 minutes')
  and a.legs<cfg.max_legs and coalesce(a.rotation,0)<8 and a.block+g.block<=cfg.max_block and s.since_check+g.block<9000 and s.condition-greatest(1,ceil(g.block/60.0))>=60
 order by return_to_base desc nulls last,difference,g.dep,f.number,s.reg,v.id limit 16
 ) select coalesce(jsonb_agg(jsonb_build_object('flight',number,'date',d,'departure',dep_airport,'arrival',arr_airport,'type',type,'source_type',source_type,'source_at',source_at,'original_dep_utc',original_dep_utc,'reg',reg,'initial_location',location,'state_at',state_at,'rule_at',rule_at,'availability_id',availability_id,'qualification_at',qualification_at,'dep_at',dep,'arr_at',arr,'occupied_from',prep,'occupied_until',until,'block_min',block,'turn_min',turn,'rotation_order',rotation_order,'programme_at',programme_at,'return_to_base',return_to_base) order by return_to_base desc nulls last,difference,dep,number,reg),'[]'::jsonb) into out_rows from candidates;
 if jsonb_array_length(out_rows)>0 then reason:='AVAILABLE';end if;
 return jsonb_build_object('date',d,'departure',origin,'after',p_after,'rows',out_rows,'parked',parked,'reason',reason,'continuation',continuing,'service_reg',case when continuing then prior.reg end,'service_end',case when continuing then service_slot.ends_at end);
end $$;

create or replace function public.lat_late_confirm(p_departure text,p_after timestamptz,p_expected jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare p jsonb; e jsonb; d date:=(now() at time zone 'UTC')::date; me uuid:=auth.uid();
begin
 if not public.lat_assign_actor(me) then raise exception 'PILOTE_NON_AUTORISE' using errcode='42501';end if;
 if current_setting('transaction_isolation')<>'read committed' then raise exception 'ISOLATION_NON_SUPPORTEE' using errcode='40001';end if;
 if p_expected is null or jsonb_typeof(p_expected)<>'object' or pg_column_size(p_expected)>100000 then raise exception 'APERCU_INVALIDE' using errcode='22023';end if;
 lock table public.company_flights,public.pilots,public.tracker_pilots,public.aircraft_state,public.aircraft_log,public.aircraft_bookings,public.lat_assign_availability,public.lat_assign_qualifications,public.lat_assignments,public.lat_auto_settings,public.lat_auto_route_rules,public.lat_auto_days,public.lat_auto_occurrences,public.lat_late_dispatches in share row exclusive mode nowait;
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

revoke all on function public.lat_late_preview(text,timestamptz),public.lat_late_confirm(text,timestamptz,jsonb),public.lat_roster_origin(public.lat_assign_availability,text,text,date,timestamptz) from public,anon,authenticated;
grant execute on function public.lat_late_preview(text,timestamptz),public.lat_late_confirm(text,timestamptz,jsonb) to authenticated;
commit;
