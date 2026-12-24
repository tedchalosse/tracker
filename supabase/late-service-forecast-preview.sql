begin;
do $$ begin
 if to_regprocedure('public.lat_catalogue_operates(public.company_flights,date)') is null
 or to_regprocedure('public.lat_late_preview(text,timestamptz)') is null
 or to_regprocedure('public.lat_late_service_idle(public.aircraft_state,public.lat_assignments)') is null then
  raise exception 'LAT_PROGRAMME_SAISONNIER_ET_CONTINUATION_REQUIS';
 end if;
end $$;
-- Same-day planning is a read-only augmentation. Keep the existing confirmation
-- contract and rows byte-for-byte identical; never reserve, assign or move an aircraft.
create or replace function public.lat_late_service_preview(p_departure text,p_after timestamptz) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare p jsonb; e jsonb; result jsonb:='[]'; best jsonb; night jsonb:=null;
 d date:=(now() at time zone 'UTC')::date; me uuid:=auth.uid();
 cfg public.lat_auto_settings; slot public.lat_assign_availability; plane public.aircraft_state;
 idx integer:=0; dutylegs integer; dutyblock numeric; dutyfirst timestamptz;
 airlegs integer; airblock integer; airrotation integer;
 firstblock integer; firstwear integer; until_at timestamptz; firstreg text;
begin
 -- This function is not a second source of first-sector eligibility.
 p:=public.lat_late_preview(p_departure,p_after);
 select * into cfg from public.lat_auto_settings where singleton;
 select count(*),coalesce(sum(extract(epoch from(a.arr_at-a.dep_at))/60),0),min(a.occupied_from)
 into dutylegs,dutyblock,dutyfirst from public.lat_assignments a
 where a.pilot_id=me and a.state='planned' and a.departure_date=d;

 for e in select value from jsonb_array_elements(p->'rows') loop
  best:='[]';
  firstreg:=e->>'reg';
  select v.* into strict slot from public.lat_assign_availability v
   where v.id=(e->>'availability_id')::bigint and v.pilot_id=me and v.active;
  select s.* into strict plane from public.aircraft_state s where s.reg=firstreg;
  select count(*),coalesce(sum(o.block_min),0),coalesce(max(o.rotation_order),0)
   into airlegs,airblock,airrotation from public.lat_auto_occurrences o where o.reg=firstreg and o.departure_date=d;
  firstblock:=(e->>'block_min')::integer;
  firstwear:=greatest(1,ceil(firstblock/60.0)::integer);
  until_at:=(e->>'occupied_until')::timestamptz;

  -- The existing late confirmation can continue only on this same aircraft,
  -- after an observed arrival, maintenance and a fresh 45-minute preparation.
  -- No second widebody sector is forecast. The catalogue search is bounded and
  -- ranked by complete return-to-base rotations, leg count, then useful block.
  if plane.type not in('A359','B77W') and dutylegs<3 then
   with recursive paths(n,airport,ready,block,wear,used,legs) as (
    select 0,e->>'arrival',until_at,firstblock,firstwear,
     array[regexp_replace(e->>'flight','^LAT0+','LAT')], '[]'::jsonb
    union all
    select w.n+1,f.arr_airport,f.until_at,w.block+f.block,w.wear+f.wear,
      w.used||f.normal, w.legs||jsonb_build_array(jsonb_build_object(
       'flight',f.number,'departure',w.airport,'arrival',f.arr_airport,'type',plane.type,'reg',firstreg,
       'date',d,'dep_at',f.dep,'arr_at',f.arr_at,'occupied_until',f.until_at,'block_min',f.block,
       'escale_min',floor(extract(epoch from(f.dep-(case when w.n=0 then (e->>'arr_at')::timestamptz else (w.legs->(w.n-1)->>'arr_at')::timestamptz end)))/60)::int,
       'turn_min',f.turn,'status','forecast'))
    from paths w cross join lateral (
     select f.number,f.arr_airport,g.block,g.dep,g.dep+make_interval(mins=>g.block) as arr_at,
      t.turn,g.dep+make_interval(mins=>g.block+t.turn) as until_at,
      greatest(1,ceil(g.block/60.0)::integer) as wear,
      regexp_replace(f.number,'^LAT0+','LAT') as normal
     from public.company_flights f
     join public.lat_auto_route_rules r on r.departure=f.dep_airport and r.arrival=f.arr_airport
      and r.active and r.aircraft_type=plane.type and (r.aircraft_type=f.aircraft_type or r.block_min is not null)
     cross join lateral (select case when f.aircraft_type=plane.type then f.block_min else r.block_min end as block,
      date_trunc('minute',w.ready+interval '46 minutes')+
       case when w.ready>date_trunc('minute',w.ready) then interval '1 minute' else interval '0 minutes' end as dep) g
     cross join lateral (select greatest(cfg.min_turn,r.turn_min,30+10*ceil(g.block/60.0)::int,45) as turn) t
     where w.n<3 and dutylegs+w.n+2<=4
      and airlegs+w.n+2<=cfg.max_legs and airrotation+w.n+2<=8
      and public.lat_catalogue_operates(f,d) and f.dep_airport=w.airport
      and f.number~'^LAT[0-9]{2,4}[A-Z]?$'
      and not (regexp_replace(f.number,'^LAT0+','LAT')=any(w.used))
      and not exists(select 1 from public.company_flights f2
       where public.lat_catalogue_operates(f2,d) and f2.number<>f.number and
        regexp_replace(f2.number,'^LAT0+','LAT')=regexp_replace(f.number,'^LAT0+','LAT'))
      and not exists(select 1 from public.lat_auto_occurrences a where a.departure_date=d and regexp_replace(a.flight_number,'^LAT0+','LAT')=regexp_replace(f.number,'^LAT0+','LAT'))
      and not exists(select 1 from public.lat_assignments a where a.departure_date=d and regexp_replace(a.flight_number,'^LAT0+','LAT')=regexp_replace(f.number,'^LAT0+','LAT'))
      and (g.dep at time zone 'UTC')::date=d and slot.ends_at>=g.dep+make_interval(mins=>g.block+t.turn)
      and g.block between 20 and 480 and dutyblock+w.block+g.block<=480
      and g.dep+make_interval(mins=>g.block+30)<=coalesce(dutyfirst,(e->>'occupied_from')::timestamptz)+interval '12 hours'
      and airblock+w.block+g.block<=cfg.max_block and plane.since_check+w.block+g.block<9000
      and plane.condition-w.wear-greatest(1,ceil(g.block/60.0)::integer)>=60
      -- Existing independent assignments are never silently moved or bypassed.
      and not exists(select 1 from public.lat_assignments a where a.pilot_id=me and a.state='planned' and a.departure_date<>d and a.occupied_until>g.dep-interval '12 hours 45 minutes')
     order by (f.arr_airport=slot.departure) desc,
      abs(extract(epoch from(g.dep-((d+f.dep_utc::time) at time zone 'UTC')))),f.number
     limit 8
    ) f
   ) select legs into best from paths order by (airport=slot.departure) desc,n desc,block desc,legs::text limit 1;
  end if;
  result:=result||jsonb_build_array(jsonb_build_object('first_index',idx,'legs',coalesce(best,'[]'::jsonb),'slot_end',slot.ends_at));
  idx:=idx+1;
 end loop;

 -- Night service invitation is NOT an eligible first row and cannot be passed to
 -- late_confirm. It is an actual still-available aircraft and scheduled route,
 -- under a specific hypothetical 16-hour-or-shorter voluntary slot.
 -- Never ask to change an ongoing service or suggest a future booking.
 if p->>'reason' in ('AVAILABLE','NO_COMPATIBLE_DEPARTURE','NO_VOLUNTARY_WINDOW')
  and not coalesce((p->>'continuation')::boolean,false)
  and dutylegs=0 and not exists(select 1 from public.aircraft_bookings b where b.user_id=me and b.kind='vol' and b.until>now())
  and not exists(select 1 from public.lat_assignments a where a.pilot_id=me and a.state='planned' and a.occupied_until>now()) then
  select jsonb_build_object('flight',f.number,'departure',f.dep_airport,'arrival',f.arr_airport,'reg',s.reg,'type',s.type,
    'dep_at',g.dep,'arr_at',g.dep+make_interval(mins=>g.block),'start',g.dep-interval '45 minutes',
    'end',g.dep+make_interval(mins=>g.block+t.turn),
    'rest_until',g.dep+make_interval(mins=>g.block+30)+interval '14 hours',
    'conflict',exists(select 1 from public.lat_assign_availability v where v.pilot_id=me and v.active
      and v.starts_at<g.dep+make_interval(mins=>g.block+t.turn) and v.ends_at>g.dep-interval '45 minutes'),
    'status','invitation') into night
   from public.company_flights f
   join public.lat_auto_route_rules r on r.departure=f.dep_airport and r.arrival=f.arr_airport and r.active
    and (r.aircraft_type=f.aircraft_type or r.block_min is not null)
   join public.aircraft_state s on s.type=r.aircraft_type and s.location=f.dep_airport
   join public.lat_assign_qualifications q on q.pilot_id=me and q.active and q.aircraft_type=s.type
   cross join lateral(select greatest(p_after,((d+f.dep_utc::time) at time zone 'UTC')) as dep,
    case when f.aircraft_type=s.type then f.block_min else r.block_min end as block)g
   cross join lateral(select greatest(cfg.min_turn,r.turn_min,30+10*ceil(g.block/60.0)::int,120) as turn)t
   left join lateral(select count(*) as legs,coalesce(max(a.rotation_order),0) as rotation,coalesce(sum(a.block_min),0) as block
    from public.lat_auto_occurrences a where a.reg=s.reg and a.departure_date=d)a on true
   where public.lat_catalogue_operates(f,d) and f.dep_airport=p_departure
    and f.number~'^LAT[0-9]{2,4}[A-Z]?$' and f.dep_utc::time>=time '18:00'
    and s.type in('A359','B77W') and public.lat_late_aircraft_idle(s)
    and s.updated_at between now()-interval '24 hours' and now()+interval '15 seconds'
    and g.block between 240 and 720 and (g.dep at time zone 'UTC')::date=d
    and ((g.dep+make_interval(mins=>g.block)) at time zone 'UTC')::date>d
    and ((g.dep-interval '45 minutes') at time zone 'UTC')::date=d
    and g.dep-interval '45 minutes'>=now()+interval '1 minute'
    and g.block+t.turn+45<=960
    and g.block+75<=case when g.block>480 then 840 else 720 end
    and a.legs<cfg.max_legs and a.rotation<8 and a.block+g.block<=cfg.max_block
    and s.since_check+g.block<9000 and s.condition-greatest(1,ceil(g.block/60.0))>=60
    and not exists(select 1 from public.company_flights f2 where public.lat_catalogue_operates(f2,d) and f2.number<>f.number and regexp_replace(f2.number,'^LAT0+','LAT')=regexp_replace(f.number,'^LAT0+','LAT'))
    and not exists(select 1 from public.lat_auto_occurrences a where a.departure_date=d and regexp_replace(a.flight_number,'^LAT0+','LAT')=regexp_replace(f.number,'^LAT0+','LAT'))
    and not exists(select 1 from public.lat_assignments a where a.departure_date=d and regexp_replace(a.flight_number,'^LAT0+','LAT')=regexp_replace(f.number,'^LAT0+','LAT'))
    and not exists(select 1 from public.lat_assignments a where a.pilot_id=me and a.state='planned' and a.departure_date<>d and a.occupied_until>g.dep-interval '14 hours 45 minutes')
    and not exists(select 1 from public.lat_assign_availability v where v.pilot_id=me and v.active and v.departure=p_departure
     and v.starts_at<=g.dep-interval '45 minutes' and v.ends_at>=g.dep+make_interval(mins=>g.block+t.turn))
   order by g.dep,f.number,s.reg limit 1;
 end if;
 return p||jsonb_build_object('rotation_previews',result,'night_offer',night);
end $$;
revoke all on function public.lat_late_service_preview(text,timestamptz) from public,anon,authenticated;
grant execute on function public.lat_late_service_preview(text,timestamptz) to authenticated;
notify pgrst,'reload schema';
commit;
