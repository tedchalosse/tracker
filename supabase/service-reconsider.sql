begin;
-- LAT Test.40: explicit, consented reconsideration of a personally released
-- current-day official flight. No reservation or assignment is created.
do $guard$
declare tab record; fp jsonb; fingerprints jsonb:='{}';
begin
 for tab in select c.oid,format('%I.%I',n.nspname,c.relname) fqname
 from pg_class c join pg_namespace n on n.oid=c.relnamespace
 where n.nspname='public' and c.relkind in('r','p') and c.relname in ('pilots','tracker_pilots','aircraft_state','aircraft_log','aircraft_bookings','company_flights','lat_assign_availability','lat_assign_qualifications','lat_assignments','lat_auto_settings','lat_auto_route_rules','lat_auto_days','lat_auto_occurrences','lat_crew_rosters','lat_late_dispatches','lat_parked_confirmations','lat_catalogue_archive_20261224','lat_catalogue_provenance_20261224','lat_assignment_declines','lat_programme_cancellations') order by c.oid
 loop
  execute 'lock table '||tab.fqname||' in share mode nowait';
  execute format('select jsonb_build_array(count(*),md5(coalesce(string_agg(md5(to_jsonb(x)::text),'''' order by md5(to_jsonb(x)::text)),''''))) from %s x',tab.fqname) into fp;
  fingerprints:=fingerprints||jsonb_build_object(tab.fqname,fp);
 end loop;
 if (select count(*) from jsonb_object_keys(fingerprints))<>20 or to_regprocedure('public.lat_service_rotation_today()') is null then raise exception 'LAT_TEST37_REQUIS';end if;
 perform set_config('lat.reconsider_guard',fingerprints::text,true);
end $guard$;
create table if not exists public.lat_assignment_decline_reconsiderations(
 id bigint generated always as identity primary key,
 flight_number text not null,departure_date date not null,pilot_id uuid not null,
 reconsidered_at timestamptz not null default now(),previous_refusal jsonb not null
);
alter table public.lat_assignment_decline_reconsiderations enable row level security;
revoke all on public.lat_assignment_decline_reconsiderations from public,anon,authenticated;
-- Official-first service extension; installation only, no operational rows touched.
do $versions$
declare chain text:=pg_get_functiondef('public.lat_service_official_chain(jsonb)'::regprocedure); cand text:=pg_get_functiondef('public.lat_service_official_candidate()'::regprocedure);
begin
 if position('last_arrival:=o.arrival;ready:=o.occupied_until' in chain)=0 or position('o.occupied_until>v.ends_at' in chain)=0 or position('and not exists(select 1 from public.lat_assignment_declines' in cand)=0 then raise exception 'LAT_ROTATION_VERSION_INATTENDUE';end if;
end $versions$;
create or replace function public.lat_service_official_chain(p_anchor jsonb) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare me uuid:=auth.uid(); d date:=(now() at time zone 'UTC')::date; o public.lat_auto_occurrences; s public.aircraft_state; v public.lat_assign_availability;
 last_arrival text:=p_anchor->>'arrival'; ready timestamptz:=(p_anchor->>'occupied_until')::timestamptz;
 result jsonb:='[]'; extra jsonb:='[]'; n int; block numeric; start_at timestamptz; w int; projected int; anchor_exists boolean;
 last_dep timestamptz:=(p_anchor->>'dep_at')::timestamptz; cfg public.lat_auto_settings; airlegs int; airblock int; airrotation int; base_duty_block numeric;
begin
 select * into s from public.aircraft_state where reg=p_anchor->>'reg';
 select * into v from public.lat_assign_availability where id=(p_anchor->>'availability_id')::bigint and pilot_id=me and active;
 if not found or s.reg is null or not s.active or s.pending_maint<>0 or s.pending_hard or s.condition<60 or s.since_check<0 or s.since_check>=9000
 or s.updated_at not between now()-interval '24 hours' and now()+interval '15 seconds'
 or not exists(select 1 from public.lat_assign_qualifications q where q.pilot_id=me and q.active and q.aircraft_type=s.type)
 or exists(select 1 from public.aircraft_bookings b where b.reg=s.reg and b.until>now() and (b.user_id<>me or b.kind<>'vol')) then return result;end if;
 select count(*),coalesce(sum(extract(epoch from(a.arr_at-a.dep_at))/60),0),min(a.occupied_from) into n,block,start_at
 from public.lat_assignments a where a.pilot_id=me and a.state='planned' and a.departure_date=d;
 select exists(select 1 from public.lat_assignments a where a.state='planned' and a.pilot_id=me and a.departure_date=d and a.flight_number=p_anchor->>'flight') into anchor_exists;
 if not anchor_exists then n:=n+1;block:=block+(p_anchor->>'block_min')::int;end if;
 projected:=case when (p_anchor->>'arr_at')::timestamptz>now() then (p_anchor->>'block_min')::int else 0 end;
 w:=case when projected>0 then greatest(1,ceil(projected/60.0)::int) else 0 end;
 start_at:=coalesce(start_at,(p_anchor->>'occupied_from')::timestamptz);
 for o in select * from public.lat_auto_occurrences x where x.reg=s.reg and x.departure_date=d and x.dep_at>(p_anchor->>'dep_at')::timestamptz order by x.dep_at,x.flight_number loop
  exit when n>=4 or o.departure<>last_arrival or o.occupied_from<ready or o.dep_at<=now() or o.occupied_until>v.ends_at
   or o.aircraft_type<>s.type or block+o.block_min>480 or o.arr_at+interval '30 minutes'>start_at+interval '12 hours'
   or s.since_check+projected+o.block_min>=9000 or s.condition-w-greatest(1,ceil(o.block_min/60.0))<60 or not public.lat_auto_source_valid(o)
   or exists(select 1 from public.lat_assignments a where a.departure_date=d and a.flight_number=o.flight_number and a.state='planned')
   or exists(select 1 from public.lat_assignment_declines a where a.departure_date=d and a.pilot_id=me and a.flight_number=o.flight_number);
  result:=result||jsonb_build_array(jsonb_build_object('flight',o.flight_number,'date',d,'departure',o.departure,'arrival',o.arrival,'type',o.aircraft_type,'reg',o.reg,
   'dep_at',o.dep_at,'arr_at',o.arr_at,'occupied_until',o.occupied_until,'block_min',o.block_min,'status','forecast'));
  n:=n+1;block:=block+o.block_min;projected:=projected+o.block_min;w:=w+greatest(1,ceil(o.block_min/60.0)::int);last_arrival:=o.arrival;ready:=o.occupied_until;last_dep:=o.dep_at;
 end loop;
 -- The official chain still has priority. Fill only a genuine gap after
 -- its LAST sector; never replace or jump over an unresolved official leg.
 if n>=4 or block>=480 or not exists(select 1 from public.lat_auto_settings where singleton and enabled and auto_assign_enabled)
  or exists(select 1 from public.lat_auto_occurrences x where x.reg=s.reg and x.departure_date=d and x.dep_at>last_dep)
  or exists(select 1 from public.lat_assignments a where a.state='planned' and (a.reg=s.reg or a.pilot_id=me) and a.occupied_until>ready)
 then return result;end if;
 select * into cfg from public.lat_auto_settings where singleton;
 base_duty_block:=block;
 select count(*),coalesce(sum(x.block_min),0),coalesce(max(x.rotation_order),0)
 into airlegs,airblock,airrotation from public.lat_auto_occurrences x where x.reg=s.reg and x.departure_date=d;
 -- Use catalogue routes, exactly the existing supplemental eligibility
 -- constraints, but as a read-only projection from the last official arrival.
 -- Do not book, add, move or assign an occurrence before actual arrival.
 with recursive paths(k,airport,ready_at,added_block,added_wear,used,rows,release_at) as (
  select 0,last_arrival,ready,0,0,array[]::text[],'[]'::jsonb,ready
  union all
  select p.k+1,f.arr_airport,f.until_at,p.added_block+f.block,p.added_wear+f.wear,p.used||f.normal,
   p.rows||jsonb_build_array(jsonb_build_object('flight',f.number,'date',d,'departure',p.airport,'arrival',f.arr_airport,'type',s.type,'reg',s.reg,
    'dep_at',f.dep,'arr_at',f.arr_at,'occupied_until',f.until_at,'block_min',f.block,'status','forecast','supplementary',true)), f.arr_at+interval '30 minutes'
  from paths p cross join lateral(
   select f.number,f.arr_airport,g.block,g.dep,
    g.dep+make_interval(mins=>g.block) arr_at,g.dep+make_interval(mins=>g.block+t.turn) until_at,
    greatest(1,ceil(g.block/60.0)::int) wear,regexp_replace(f.number,'^LAT0+','LAT') normal
   from public.company_flights f join public.lat_auto_route_rules r on r.departure=f.dep_airport and r.arrival=f.arr_airport
    and r.active and r.aircraft_type=s.type and (r.aircraft_type=f.aircraft_type or r.block_min is not null)
   cross join lateral(select case when f.aircraft_type=s.type then f.block_min else r.block_min end block,
    date_trunc('minute',greatest(p.ready_at,now())+interval '46 minutes')+interval '1 minute' dep)g
   cross join lateral(select greatest(cfg.min_turn,r.turn_min,30+10*ceil(g.block/60.0)::int,case when s.type in('A359','B77W') then 120 else 45 end) turn)t
   where n+p.k+1<=4 and airlegs+p.k+1<=cfg.max_legs and airrotation+p.k+1<=8
    and public.lat_catalogue_operates(f,d) and f.dep_airport=p.airport and f.number~'^LAT[0-9]{2,4}[A-Z]?$'
    and not(regexp_replace(f.number,'^LAT0+','LAT')=any(p.used))
    and not exists(select 1 from public.company_flights f2 where public.lat_catalogue_operates(f2,d) and f2.number<>f.number and regexp_replace(f2.number,'^LAT0+','LAT')=regexp_replace(f.number,'^LAT0+','LAT'))
    and not exists(select 1 from public.lat_auto_occurrences x where x.departure_date=d and regexp_replace(x.flight_number,'^LAT0+','LAT')=regexp_replace(f.number,'^LAT0+','LAT'))
    and not exists(select 1 from public.lat_assignments a where a.departure_date=d and regexp_replace(a.flight_number,'^LAT0+','LAT')=regexp_replace(f.number,'^LAT0+','LAT'))
    and not exists(select 1 from public.lat_programme_cancellations a where a.departure_date=d and a.reprogrammed_at is null and regexp_replace(a.flight_number,'^LAT0+','LAT')=regexp_replace(f.number,'^LAT0+','LAT'))
    and not exists(select 1 from public.lat_assignment_declines a where a.pilot_id=me and a.departure_date=d and regexp_replace(a.flight_number,'^LAT0+','LAT')=regexp_replace(f.number,'^LAT0+','LAT'))
    and (g.dep at time zone 'UTC')::date=d and v.ends_at>=g.dep+make_interval(mins=>g.block+t.turn)
    and g.block between 20 and 480 and base_duty_block+p.added_block+g.block<=480
    and g.dep+make_interval(mins=>g.block+30)<=start_at+interval '12 hours'
    and airblock+p.added_block+g.block<=cfg.max_block and s.since_check+projected+p.added_block+g.block<9000
    and s.condition-w-p.added_wear-greatest(1,ceil(g.block/60.0)::int)>=60
    and not exists(select 1 from public.lat_assignments a where a.pilot_id=me and a.state='planned' and a.departure_date<>d and a.occupied_until>g.dep-interval '12 hours 45 minutes')
   order by g.block desc,(f.arr_airport=v.departure) desc,f.number limit 8
  )f
 )select rows into extra from paths order by (k>0) desc,release_at desc,(airport=v.departure) desc,added_block desc,k desc,rows::text limit 1;
 return result||coalesce(extra,'[]'::jsonb);
end $$;
create or replace function public.lat_service_official_candidate() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare me uuid:=auth.uid(); d date:=(now() at time zone 'UTC')::date; prior public.lat_assignments; has_prior boolean; quote jsonb; cfg public.lat_auto_settings;
begin
 if not public.lat_assign_actor(me) then return null;end if;
 select * into cfg from public.lat_auto_settings where singleton;
 if not cfg.enabled or not cfg.auto_assign_enabled then return null;end if;
 select a.* into prior from public.lat_assignments a where a.pilot_id=me and a.state='planned' and a.departure_date=d order by a.dep_at desc limit 1;
 has_prior:=found;
 if has_prior and (prior.occupied_until>now() or not exists(select 1 from public.aircraft_state s where s.reg=prior.reg and public.lat_late_service_position(prior,s))) then return null;end if;
 select jsonb_build_object('flight',o.flight_number,'date',d,'departure',o.departure,'arrival',o.arrival,'type',o.aircraft_type,'reg',o.reg,
  'dep_at',o.dep_at,'arr_at',o.arr_at,'occupied_from',o.occupied_from,'occupied_until',o.occupied_until,'block_min',o.block_min,'turn_min',o.turn_min,'status','forecast',
  'availability_id',v.id,'state_at',s.updated_at,'qualification_at',q.validated_at,'programme_at',dayrow.generated_at,'slot_end',v.ends_at,'slot_start',v.starts_at)
 into quote
 from public.lat_auto_occurrences o join public.lat_auto_days dayrow using(departure_date)
 join public.aircraft_state s on s.reg=o.reg and s.type=o.aircraft_type and s.location=o.departure
 join public.lat_assign_qualifications q on q.pilot_id=me and q.active and q.aircraft_type=o.aircraft_type
 join public.lat_assign_availability v on v.pilot_id=me and v.active and v.starts_at<=o.occupied_from and v.ends_at>=o.occupied_until
 left join lateral(select count(*) n,coalesce(sum(extract(epoch from(a.arr_at-a.dep_at))/60),0) b,min(a.occupied_from) prep
   from public.lat_assignments a where a.pilot_id=me and a.state='planned' and a.departure_date=d) duty on true
 where o.departure_date=d and o.occupied_from>=now()+interval '2 minutes' and public.lat_auto_source_valid(o)
 and (case when has_prior then o.reg=prior.reg and o.departure=prior.arrival and v.id=prior.availability_id and o.occupied_from>=prior.occupied_until else v.departure=o.departure end)
 and s.active and s.condition-greatest(1,ceil(o.block_min/60.0))>=60 and s.since_check>=0 and s.since_check+o.block_min<9000 and s.pending_maint=0 and not s.pending_hard
 and s.updated_at between now()-interval '24 hours' and now()+interval '15 seconds'
 and duty.n<4 and duty.b+o.block_min<=case when duty.n=0 and s.type in('A359','B77W') then 720 else 480 end
 and o.arr_at+interval '30 minutes'<=coalesce(duty.prep,o.occupied_from)+make_interval(hours=>case when duty.n=0 and o.block_min>480 then 14 else 12 end)
 and not exists(select 1 from public.aircraft_bookings b where (b.reg=o.reg or b.user_id=me) and b.until>now())
 and not exists(select 1 from public.lat_assignments a where a.departure_date=d and a.state='planned' and regexp_replace(a.flight_number,'^LAT0+','LAT')=regexp_replace(o.flight_number,'^LAT0+','LAT'))
 and not exists(select 1 from public.lat_assignment_declines a where a.pilot_id=me and a.departure_date=d and regexp_replace(a.flight_number,'^LAT0+','LAT')=regexp_replace(o.flight_number,'^LAT0+','LAT'))
 and not exists(select 1 from public.lat_auto_occurrences x where x.departure_date=d and x.flight_number<>o.flight_number and regexp_replace(x.flight_number,'^LAT0+','LAT')=regexp_replace(o.flight_number,'^LAT0+','LAT'))
 and not exists(select 1 from public.lat_assignments a where a.pilot_id=me and a.state='planned' and (a.departure_date<>d and a.occupied_until>o.occupied_from-interval '12 hours' or a.occupied_until>o.occupied_from and a.occupied_from<o.occupied_until))
 and not exists(select 1 from public.lat_auto_occurrences x where x.reg=o.reg and x.dep_at<o.dep_at and (x.occupied_until>now() or x.arr_at>=s.updated_at)
  and not(has_prior and x.departure_date=prior.departure_date and x.flight_number=prior.flight_number and public.lat_late_service_position(prior,s)))
 and not exists(select 1 from public.lat_assignments a where a.reg=o.reg and a.state='planned' and a.occupied_from<o.occupied_until and a.occupied_until>o.occupied_from)
 order by v.starts_at,coalesce((public.lat_service_official_chain(jsonb_build_object('flight',o.flight_number,'date',d,'departure',o.departure,'arrival',o.arrival,'type',o.aircraft_type,'reg',o.reg,
  'dep_at',o.dep_at,'arr_at',o.arr_at,'occupied_from',o.occupied_from,'occupied_until',o.occupied_until,'block_min',o.block_min,'turn_min',o.turn_min,'status','forecast',
  'availability_id',v.id,'state_at',s.updated_at,'qualification_at',q.validated_at,'programme_at',dayrow.generated_at,'slot_end',v.ends_at,'slot_start',v.starts_at))->(-1)->>'occupied_until')::timestamptz,o.occupied_until) desc,o.dep_at,o.flight_number,o.reg,v.id limit 1;
 return quote;
end $$;
create or replace function public.lat_service_rotation_today() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare d date:=(now() at time zone 'UTC')::date; me uuid:=auth.uid();
 cfg public.lat_auto_settings; prior public.lat_assignments; slot public.lat_assign_availability; plane public.aircraft_state;
 p jsonb; e jsonb; result jsonb:='[]'; best jsonb; candidates jsonb:='[]'; chosen jsonb; legs jsonb;
 dep_after timestamptz:=date_trunc('minute',now()+interval '46 minutes')+interval '1 minute';
 dutylegs int; dutyblock numeric; dutyfirst timestamptz; airlegs int; airblock int; airrotation int;
 ready timestamptz; wear int; projected_block int; flown boolean:=false; has_prior boolean;
 reason text:='NO_COMPATIBLE_DEPARTURE';
begin
 if not public.lat_assign_actor(me) then raise exception 'PILOTE_NON_AUTORISE' using errcode='42501';end if;
 select * into cfg from public.lat_auto_settings where singleton;
 if not cfg.enabled or not cfg.auto_assign_enabled then return jsonb_build_object('date',d,'status','inactive','rows',result);end if;
 if not exists(select 1 from public.lat_auto_days where departure_date=d) then
  return jsonb_build_object('date',d,'status','not-generated','rows',result);end if;
 select a.* into prior from public.lat_assignments a where a.pilot_id=me and a.state='planned' and a.departure_date=d order by a.dep_at desc,a.flight_number desc limit 1;
 has_prior:=found;
 if has_prior then
  select s.* into plane from public.aircraft_state s where s.reg=prior.reg;
  if not found then return jsonb_build_object('date',d,'status','review','rows',result);end if;
  select v.* into slot from public.lat_assign_availability v where v.id=prior.availability_id and v.pilot_id=me and v.active;
  if not found then return jsonb_build_object('date',d,'status','review','rows',result);end if;
  flown:=public.lat_late_service_position(prior,plane);
  if not flown and (prior.arr_at<=now() or public.lat_assign_review(prior) or plane.location<>prior.departure) then
   return jsonb_build_object('date',d,'status','review','rows',result);end if;
 end if;
 -- Dated official departures take precedence over supplementary flights.
 if (not has_prior or flown) and (dep_after at time zone 'UTC')::date=d then
  e:=public.lat_service_official_candidate();
  if e is not null then
   legs:=public.lat_service_official_chain(e);
   return jsonb_build_object('date',d,'status','ready','operation','claim','candidate',e,'departure',e->>'departure','after',dep_after,'slot_end',e->>'slot_end','rows',jsonb_build_array(e)||legs);
  end if;
 end if;
 if has_prior then
  e:=to_jsonb(prior)||jsonb_build_object('flight',prior.flight_number,'block_min',floor(extract(epoch from(prior.arr_at-prior.dep_at))/60)::int);
  legs:=public.lat_service_official_chain(e);
  if jsonb_array_length(legs)>0 and (not flown or not coalesce((legs->0->>'supplementary')::boolean,false)) then return jsonb_build_object('date',d,'status',case when flown then 'escale' else 'assigned' end,'slot_end',slot.ends_at,'rows',legs);end if;
 end if;
 -- Use the EXISTING eligible candidates and projected routes; no independent
 -- implementation of first-leg checks. Balance all qualified fleet models.
 if (not has_prior or flown) and (dep_after at time zone 'UTC')::date=d then
  for slot in select v.* from public.lat_assign_availability v
   where v.pilot_id=me and v.active and v.ends_at>dep_after
    and (not has_prior or v.id=prior.availability_id)
   order by v.starts_at,v.id limit 14
  loop
   p:=public.lat_late_service_preview(slot.departure,dep_after);reason:=coalesce(p->>'reason',reason);
   for e in select value from jsonb_array_elements(p->'rows') loop
    if (e->>'availability_id')::bigint<>slot.id then continue;end if;
    select value->'legs' into legs from jsonb_array_elements(p->'rotation_previews') as a(value)
     where (value->>'first_index')::int=(select ordinality-1 from jsonb_array_elements(p->'rows') with ordinality as b(value,ordinality) where value=e limit 1);
    legs:=coalesce(legs,'[]');
    candidates:=candidates||jsonb_build_array(jsonb_build_object('candidate',e,'departure',p->>'departure','after',dep_after,'rows',
     jsonb_build_array(e||jsonb_build_object('status','forecast'))||legs,'slot_start',slot.starts_at,'slot_end',slot.ends_at,
     'block',(e->>'block_min')::int+coalesce((select sum((x->>'block_min')::int) from jsonb_array_elements(legs)x),0),'count',1+jsonb_array_length(legs)));
   end loop;
   if jsonb_array_length(candidates)>0 then exit;end if;
  end loop;
  if jsonb_array_length(candidates)>0 then
   select value into chosen from jsonb_array_elements(candidates) order by (value->'rows'->(-1)->>'occupied_until')::timestamptz desc nulls last,(value->>'block')::int desc,(value->>'count')::int desc,value->'candidate'->>'dep_at',value->'candidate'->>'flight',value->'candidate'->>'reg' limit 1;
   return chosen||jsonb_build_object('date',d,'status','ready');
  end if;
 end if;
 if not has_prior then return jsonb_build_object('date',d,'status','empty','reason',reason,'rows',result);end if;
 -- The current/last official sector anchors the projected chain even before
 -- it has arrived. An elapsed time alone NEVER authorises a further sector.
 select v.* into strict slot from public.lat_assign_availability v where v.id=prior.availability_id and v.pilot_id=me and v.active;
 if not plane.active or plane.condition<60 or plane.pending_maint<>0 or plane.pending_hard or plane.since_check<0 or plane.since_check>=9000
 or plane.updated_at not between now()-interval '24 hours' and now()+interval '15 seconds'
 or not exists(select 1 from public.lat_assign_qualifications q where q.pilot_id=me and q.active and q.aircraft_type=plane.type)
 or not exists(select 1 from public.lat_auto_occurrences o where o.departure_date=d and o.flight_number=prior.flight_number and o.reg=prior.reg and o.dep_at=prior.dep_at and public.lat_auto_source_valid(o))
 or exists(select 1 from public.aircraft_bookings b where b.reg=plane.reg and b.until>now() and (b.user_id<>me or b.kind<>'vol'))
 or exists(select 1 from public.lat_assignments a where a.state='planned' and a.reg=plane.reg and a.pilot_id<>me and a.occupied_until>now())
 or exists(select 1 from public.lat_auto_occurrences o where o.reg=plane.reg and o.occupied_until>now() and not exists(select 1 from public.lat_assignments a where a.pilot_id=me and a.state='planned' and a.departure_date=o.departure_date and a.flight_number=o.flight_number))
 then return jsonb_build_object('date',d,'status','review','rows',result);end if;
 select count(*),coalesce(sum(extract(epoch from(a.arr_at-a.dep_at))/60),0),min(a.occupied_from)
  into dutylegs,dutyblock,dutyfirst from public.lat_assignments a where a.pilot_id=me and a.state='planned' and a.departure_date=d;
 select count(*),coalesce(sum(o.block_min),0),coalesce(max(o.rotation_order),0)
  into airlegs,airblock,airrotation from public.lat_auto_occurrences o where o.reg=prior.reg and o.departure_date=d;
 projected_block:=case when flown then 0 else ceil(extract(epoch from(prior.arr_at-prior.dep_at))/60)::int end;
 wear:=case when flown then 0 else greatest(1,ceil(projected_block/60.0)::int) end;
 ready:=greatest(prior.occupied_until,now());
 -- Conservative simulation of subsequent turns, within declared duty and
 -- maintenance limits. Widebodies can have a medium sector if the same
 -- verified limits permit it; long-haul usually fills the whole duty.
 with recursive paths(n,airport,ready_at,block,wear_count,used,rows) as (
  select 0,prior.arrival,ready,0,wear,array[regexp_replace(prior.flight_number,'^LAT0+','LAT')],'[]'::jsonb
  union all
  select w.n+1,f.arr_airport,f.until_at,w.block+f.block,w.wear_count+f.wear,w.used||f.normal,
   w.rows||jsonb_build_array(jsonb_build_object('flight',f.number,'departure',w.airport,'arrival',f.arr_airport,'type',plane.type,'reg',prior.reg,
   'date',d,'dep_at',f.dep,'arr_at',f.arr_at,'occupied_until',f.until_at,'block_min',f.block,
   'escale_min',floor(extract(epoch from(f.dep-(case when w.n=0 then prior.arr_at else (w.rows->(w.n-1)->>'arr_at')::timestamptz end)))/60)::int,'turn_min',f.turn,'status','forecast'))
  from paths w cross join lateral (
   select f.number,f.arr_airport,g.block,g.dep,g.dep+make_interval(mins=>g.block) arr_at,t.turn,
    g.dep+make_interval(mins=>g.block+t.turn) until_at,greatest(1,ceil(g.block/60.0)::int) wear,regexp_replace(f.number,'^LAT0+','LAT') normal
   from public.company_flights f join public.lat_auto_route_rules r on r.departure=f.dep_airport and r.arrival=f.arr_airport
    and r.active and r.aircraft_type=plane.type and (r.aircraft_type=f.aircraft_type or r.block_min is not null)
   cross join lateral(select case when f.aircraft_type=plane.type then f.block_min else r.block_min end block,
    date_trunc('minute',w.ready_at+interval '46 minutes')+interval '1 minute' dep)g
   cross join lateral(select greatest(cfg.min_turn,r.turn_min,30+10*ceil(g.block/60.0)::int,case when plane.type in('A359','B77W') then 120 else 45 end) turn)t
   where w.n<3 and dutylegs+w.n+1<=4 and airlegs+w.n+1<=cfg.max_legs and airrotation+w.n+1<=8
    and public.lat_catalogue_operates(f,d) and f.dep_airport=w.airport and f.number~'^LAT[0-9]{2,4}[A-Z]?$'
    and not(regexp_replace(f.number,'^LAT0+','LAT')=any(w.used))
    and not exists(select 1 from public.company_flights f2 where public.lat_catalogue_operates(f2,d) and f2.number<>f.number and regexp_replace(f2.number,'^LAT0+','LAT')=regexp_replace(f.number,'^LAT0+','LAT'))
    and not exists(select 1 from public.lat_auto_occurrences a where a.departure_date=d and regexp_replace(a.flight_number,'^LAT0+','LAT')=regexp_replace(f.number,'^LAT0+','LAT'))
    and not exists(select 1 from public.lat_assignments a where a.departure_date=d and regexp_replace(a.flight_number,'^LAT0+','LAT')=regexp_replace(f.number,'^LAT0+','LAT'))
    and not exists(select 1 from public.lat_programme_cancellations a where a.departure_date=d and regexp_replace(a.flight_number,'^LAT0+','LAT')=regexp_replace(f.number,'^LAT0+','LAT'))
    and not exists(select 1 from public.lat_assignment_declines a where a.pilot_id=me and a.departure_date=d and regexp_replace(a.flight_number,'^LAT0+','LAT')=regexp_replace(f.number,'^LAT0+','LAT'))
    and (g.dep at time zone 'UTC')::date=d and slot.ends_at>=g.dep+make_interval(mins=>g.block+t.turn)
    and g.block between 20 and 480 and dutyblock+w.block+g.block<=480
    and g.dep+make_interval(mins=>g.block+30)<=dutyfirst+interval '12 hours'
    and airblock+w.block+g.block<=cfg.max_block and plane.since_check+projected_block+w.block+g.block<9000
    and plane.condition-w.wear_count-greatest(1,ceil(g.block/60.0))>=60
    and not exists(select 1 from public.lat_assignments a where a.pilot_id=me and a.state='planned' and a.departure_date<>d and a.occupied_until>g.dep-interval '12 hours 45 minutes')
   order by (f.arr_airport=slot.departure) desc,abs(extract(epoch from(g.dep-((d+f.dep_utc::time) at time zone 'UTC')))),f.number limit 8
  )f
 )select rows into result from paths order by (airport=slot.departure) desc,n desc,block desc,rows::text limit 1;
 return jsonb_build_object('date',d,'status',case when flown then 'escale' else 'assigned' end,'reason',reason,'slot_end',slot.ends_at,'rows',coalesce(result,'[]'));
end $$;
revoke all on function public.lat_service_official_chain(jsonb),public.lat_service_official_candidate(),public.lat_service_rotation_today() from public,anon,authenticated;
grant execute on function public.lat_service_rotation_today() to authenticated;
-- Clone the installed official eligibility calculator. All existing safety
-- filters are preserved. The sole substitution is to require one own refusal
-- and an own released assignment instead of excluding prior refusals.
do $clone$
declare def text:=pg_get_functiondef('public.lat_service_official_candidate()'::regprocedure);
 needle text:='and not exists(select 1 from public.lat_assignment_declines a where a.pilot_id=me and a.departure_date=d and regexp_replace(a.flight_number,''^LAT0+'',''LAT'')=regexp_replace(o.flight_number,''^LAT0+'',''LAT''))';
 replacement text:='and (select count(*) from public.lat_assignment_declines a where a.pilot_id=me and a.departure_date=d and regexp_replace(a.flight_number,''^LAT0+'',''LAT'')=regexp_replace(o.flight_number,''^LAT0+'',''LAT''))=1
 and exists(select 1 from public.lat_assignments a where a.flight_number=o.flight_number and a.departure_date=d and a.pilot_id=me and a.state=''released'' and a.reg=o.reg)
 and not exists(select 1 from public.lat_programme_cancellations c where c.flight_number=o.flight_number and c.departure_date=d and c.reprogrammed_at is null)';
begin
 if (length(def)-length(replace(def,needle,'')))/length(needle)<>1 or position('public.lat_service_official_candidate()' in def)=0 then raise exception 'LAT_CANDIDAT_VERSION_INATTENDUE';end if;
 execute replace(replace(def,'public.lat_service_official_candidate()','public.lat_service_declined_candidate()'),needle,replacement);
end $clone$;
revoke all on function public.lat_service_declined_candidate() from public,anon,authenticated;
create or replace function public.lat_service_reconsider_preview() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare me uuid:=auth.uid();r jsonb;
begin
 if not public.lat_assign_actor(me) then raise exception 'PILOTE_NON_AUTORISE' using errcode='42501';end if;
 r:=public.lat_service_rotation_today();
 if r->>'status' is distinct from 'empty' then return null;end if;
 return public.lat_service_declined_candidate();
end $$;
create or replace function public.lat_service_reconsider(p_expected jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); d date:=(now() at time zone 'UTC')::date;e jsonb; ordinary jsonb; r public.lat_assignment_declines; rotation jsonb;
begin
 if not public.lat_assign_actor(me) then raise exception 'PILOTE_NON_AUTORISE' using errcode='42501';end if;
 if current_setting('transaction_isolation')<>'read committed' then raise exception 'ISOLATION_NON_SUPPORTEE' using errcode='40001';end if;
 if p_expected is null or jsonb_typeof(p_expected)<>'object' or pg_column_size(p_expected)>10000 then raise exception 'APERCU_INVALIDE' using errcode='22023';end if;
 lock table public.company_flights,public.pilots,public.tracker_pilots,public.aircraft_state,public.aircraft_log,public.aircraft_bookings,public.lat_assign_availability,public.lat_assign_qualifications,public.lat_assignments,public.lat_auto_settings,public.lat_auto_route_rules,public.lat_auto_days,public.lat_auto_occurrences,public.lat_assignment_declines,public.lat_programme_cancellations,public.lat_assignment_decline_reconsiderations in share row exclusive mode nowait;
 e:=public.lat_service_reconsider_preview();
 if e is null or e is distinct from p_expected then raise exception 'APERCU_MODIFIE_RECALCULER' using errcode='40001';end if;
 select * into strict r from public.lat_assignment_declines x where x.pilot_id=me and x.departure_date=d and regexp_replace(x.flight_number,'^LAT0+','LAT')=regexp_replace(e->>'flight','^LAT0+','LAT');
 insert into public.lat_assignment_decline_reconsiderations(flight_number,departure_date,pilot_id,previous_refusal) values(r.flight_number,r.departure_date,me,to_jsonb(r));
 delete from public.lat_assignment_declines x where x.flight_number=r.flight_number and x.departure_date=r.departure_date and x.pilot_id=me and x.declined_at=r.declined_at;
 if not found then raise exception 'REFUS_MODIFIE' using errcode='40001';end if;
 ordinary:=public.lat_service_official_candidate();rotation:=public.lat_service_rotation_today();
 if ordinary is distinct from e or rotation->>'status' is distinct from 'ready' or rotation->'candidate' is distinct from e then raise exception 'REEXAMEN_NON_CONFIRME' using errcode='40001';end if;
 return jsonb_build_object('status','reconsidered','flight',e->>'flight','reg',e->>'reg','date',d);
end $$;
revoke all on function public.lat_service_reconsider_preview(),public.lat_service_reconsider(jsonb) from public,anon,authenticated;
grant execute on function public.lat_service_reconsider_preview(),public.lat_service_reconsider(jsonb) to authenticated;
create or replace function public.lat_service_official_options() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare me uuid:=auth.uid(); d date:=(now() at time zone 'UTC')::date; prior public.lat_assignments; has_prior boolean; quote jsonb; cfg public.lat_auto_settings;
begin
 if not public.lat_assign_actor(me) then return '[]'::jsonb;end if;
 select * into cfg from public.lat_auto_settings where singleton;
 if not cfg.enabled or not cfg.auto_assign_enabled then return '[]'::jsonb;end if;
 select a.* into prior from public.lat_assignments a where a.pilot_id=me and a.state='planned' and a.departure_date=d order by a.dep_at desc limit 1;
 has_prior:=found;
 if has_prior and (prior.occupied_until>now() or not exists(select 1 from public.aircraft_state s where s.reg=prior.reg and public.lat_late_service_position(prior,s))) then return '[]'::jsonb;end if;
 with eligible as (
  select jsonb_build_object('flight',o.flight_number,'date',d,'departure',o.departure,'arrival',o.arrival,'type',o.aircraft_type,'reg',o.reg,
  'dep_at',o.dep_at,'arr_at',o.arr_at,'occupied_from',o.occupied_from,'occupied_until',o.occupied_until,'block_min',o.block_min,'turn_min',o.turn_min,'status','forecast',
  'availability_id',v.id,'state_at',s.updated_at,'qualification_at',q.validated_at,'programme_at',dayrow.generated_at,'slot_end',v.ends_at,'slot_start',v.starts_at) as e
 from public.lat_auto_occurrences o join public.lat_auto_days dayrow using(departure_date)
 join public.aircraft_state s on s.reg=o.reg and s.type=o.aircraft_type and s.location=o.departure
 join public.lat_assign_qualifications q on q.pilot_id=me and q.active and q.aircraft_type=o.aircraft_type
 join public.lat_assign_availability v on v.pilot_id=me and v.active and v.starts_at<=o.occupied_from and v.ends_at>=o.occupied_until
 left join lateral(select count(*) n,coalesce(sum(extract(epoch from(a.arr_at-a.dep_at))/60),0) b,min(a.occupied_from) prep
   from public.lat_assignments a where a.pilot_id=me and a.state='planned' and a.departure_date=d) duty on true
 where o.departure_date=d and o.occupied_from>=now()+interval '2 minutes' and public.lat_auto_source_valid(o)
 and (case when has_prior then o.reg=prior.reg and o.departure=prior.arrival and v.id=prior.availability_id and o.occupied_from>=prior.occupied_until else v.departure=o.departure end)
 and s.active and s.condition-greatest(1,ceil(o.block_min/60.0))>=60 and s.since_check>=0 and s.since_check+o.block_min<9000 and s.pending_maint=0 and not s.pending_hard
 and s.updated_at between now()-interval '24 hours' and now()+interval '15 seconds'
 and duty.n<4 and duty.b+o.block_min<=case when duty.n=0 and s.type in('A359','B77W') then 720 else 480 end
 and o.arr_at+interval '30 minutes'<=coalesce(duty.prep,o.occupied_from)+make_interval(hours=>case when duty.n=0 and o.block_min>480 then 14 else 12 end)
 and not exists(select 1 from public.aircraft_bookings b where (b.reg=o.reg or b.user_id=me) and b.until>now())
 and not exists(select 1 from public.lat_assignments a where a.departure_date=d and a.state='planned' and regexp_replace(a.flight_number,'^LAT0+','LAT')=regexp_replace(o.flight_number,'^LAT0+','LAT'))
 and not exists(select 1 from public.lat_assignment_declines a where a.pilot_id=me and a.departure_date=d and regexp_replace(a.flight_number,'^LAT0+','LAT')=regexp_replace(o.flight_number,'^LAT0+','LAT'))
 and not exists(select 1 from public.lat_auto_occurrences x where x.departure_date=d and x.flight_number<>o.flight_number and regexp_replace(x.flight_number,'^LAT0+','LAT')=regexp_replace(o.flight_number,'^LAT0+','LAT'))
 and not exists(select 1 from public.lat_assignments a where a.pilot_id=me and a.state='planned' and (a.departure_date<>d and a.occupied_until>o.occupied_from-interval '12 hours' or a.occupied_until>o.occupied_from and a.occupied_from<o.occupied_until))
 and not exists(select 1 from public.lat_auto_occurrences x where x.reg=o.reg and x.dep_at<o.dep_at and (x.occupied_until>now() or x.arr_at>=s.updated_at)
  and not(has_prior and x.departure_date=prior.departure_date and x.flight_number=prior.flight_number and public.lat_late_service_position(prior,s)))
 and not exists(select 1 from public.lat_assignments a where a.reg=o.reg and a.state='planned' and a.occupied_from<o.occupied_until and a.occupied_until>o.occupied_from)
 ), unique_quotes as (
  select distinct on(e->>'flight',e->>'reg') e from eligible
  order by e->>'flight',e->>'reg',(e->>'slot_start')::timestamptz,(e->>'availability_id')::bigint
 ), evaluated as (
  select e,public.lat_service_official_chain(e) chain from unique_quotes
 ), best as (
  select e,chain,coalesce((chain->(-1)->>'occupied_until')::timestamptz,(e->>'occupied_until')::timestamptz) as end_at from evaluated
  order by (e->>'slot_start')::timestamptz,end_at desc,(e->>'dep_at')::timestamptz,e->>'flight',e->>'reg' limit 3
 )select coalesce(jsonb_agg(jsonb_build_object('candidate',e,'rows',jsonb_build_array(e)||chain,'slot_end',e->>'slot_end','finish_at',end_at)
  order by (e->>'slot_start')::timestamptz,end_at desc,(e->>'dep_at')::timestamptz,e->>'flight',e->>'reg'),'[]'::jsonb) into quote from best;
 return quote;
end $$;
revoke all on function public.lat_service_official_options() from public,anon,authenticated;
create or replace function public.lat_service_rotation_options() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare me uuid:=auth.uid(); d date:=(now() at time zone 'UTC')::date;
begin
 if not public.lat_assign_actor(me) then raise exception 'PILOTE_NON_AUTORISE' using errcode='42501';end if;
 -- Alternatives are independent starting services, not mid-rotation swaps.
 if exists(select 1 from public.lat_assignments a where a.pilot_id=me and a.state='planned' and a.departure_date=d)
  or exists(select 1 from public.aircraft_bookings b where b.user_id=me and b.until>now()) then return '[]'::jsonb;end if;
 return public.lat_service_official_options();
end $$;
create or replace function public.lat_service_claim_option(p_expected jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare e jsonb; me uuid:=auth.uid(); d date:=(now() at time zone 'UTC')::date; a public.lat_assignments;
begin
 if not public.lat_assign_actor(me) then raise exception 'PILOTE_NON_AUTORISE' using errcode='42501';end if;
 if current_setting('transaction_isolation')<>'read committed' then raise exception 'ISOLATION_NON_SUPPORTEE' using errcode='40001';end if;
 if p_expected is null or jsonb_typeof(p_expected)<>'object' or pg_column_size(p_expected)>10000 then raise exception 'APERCU_INVALIDE' using errcode='22023';end if;
 lock table public.company_flights,public.pilots,public.tracker_pilots,public.aircraft_state,public.aircraft_log,public.aircraft_bookings,public.lat_assign_availability,public.lat_assign_qualifications,public.lat_assignments,public.lat_auto_settings,public.lat_auto_route_rules,public.lat_auto_days,public.lat_auto_occurrences,public.lat_assignment_declines,public.lat_programme_cancellations in share row exclusive mode nowait;
 select x.value->'candidate' into e from jsonb_array_elements(public.lat_service_rotation_options()) x(value) where x.value->'candidate'=p_expected limit 1;
 if e is null or e is distinct from p_expected then raise exception 'APERCU_MODIFIE_RECALCULER' using errcode='40001';end if;
 insert into public.lat_assignments(flight_number,departure_date,departure,arrival,aircraft_type,dep_at,arr_at,occupied_from,occupied_until,reg,pilot_id,availability_id,state_at,programme_at,qualification_at,state,assigned_by)
 values(e->>'flight',d,e->>'departure',e->>'arrival',e->>'type',(e->>'dep_at')::timestamptz,(e->>'arr_at')::timestamptz,(e->>'occupied_from')::timestamptz,(e->>'occupied_until')::timestamptz,e->>'reg',me,(e->>'availability_id')::bigint,(e->>'state_at')::timestamptz,(e->>'programme_at')::timestamptz,(e->>'qualification_at')::timestamptz,'planned',me)
 on conflict (flight_number,departure_date) do update set departure=excluded.departure,arrival=excluded.arrival,aircraft_type=excluded.aircraft_type,dep_at=excluded.dep_at,arr_at=excluded.arr_at,occupied_from=excluded.occupied_from,occupied_until=excluded.occupied_until,reg=excluded.reg,pilot_id=excluded.pilot_id,availability_id=excluded.availability_id,state_at=excluded.state_at,programme_at=excluded.programme_at,qualification_at=excluded.qualification_at,state='planned',assigned_by=excluded.assigned_by,assigned_at=now(),released_at=null
 where public.lat_assignments.state='released' returning * into a;
 if not found or public.lat_assign_review(a) then raise exception 'AFFECTATION_NON_CONFIRMEE' using errcode='40001';end if;
 return jsonb_build_object('status','official','flight',a.flight_number,'date',d,'reg',a.reg,'departure',a.departure,'arrival',a.arrival,'dep_at',a.dep_at,'arr_at',a.arr_at);
end $$;
revoke all on function public.lat_service_rotation_options(),public.lat_service_claim_option(jsonb) from public,anon,authenticated;
grant execute on function public.lat_service_rotation_options(),public.lat_service_claim_option(jsonb) to authenticated;

do $guard$
declare tab record; fp jsonb; fingerprints jsonb:='{}';
begin
 for tab in select c.oid,format('%I.%I',n.nspname,c.relname) fqname
 from pg_class c join pg_namespace n on n.oid=c.relnamespace
 where n.nspname='public' and c.relkind in('r','p') and c.relname in ('pilots','tracker_pilots','aircraft_state','aircraft_log','aircraft_bookings','company_flights','lat_assign_availability','lat_assign_qualifications','lat_assignments','lat_auto_settings','lat_auto_route_rules','lat_auto_days','lat_auto_occurrences','lat_crew_rosters','lat_late_dispatches','lat_parked_confirmations','lat_catalogue_archive_20261224','lat_catalogue_provenance_20261224','lat_assignment_declines','lat_programme_cancellations') order by c.oid
 loop
  execute format('select jsonb_build_array(count(*),md5(coalesce(string_agg(md5(to_jsonb(x)::text),'''' order by md5(to_jsonb(x)::text)),''''))) from %s x',tab.fqname) into fp;
  fingerprints:=fingerprints||jsonb_build_object(tab.fqname,fp);
 end loop;
 if fingerprints is distinct from current_setting('lat.reconsider_guard')::jsonb then raise exception 'LAT_REEXAMEN_DONNEES_MODIFIEES';end if;
 if has_function_privilege('authenticated','public.lat_service_declined_candidate()','EXECUTE')
  or has_function_privilege('anon','public.lat_service_reconsider_preview()','EXECUTE')
  or has_function_privilege('anon','public.lat_service_reconsider(jsonb)','EXECUTE')
  or has_function_privilege('anon','public.lat_service_rotation_options()','EXECUTE')
  or has_function_privilege('anon','public.lat_service_claim_option(jsonb)','EXECUTE')
  or has_function_privilege('authenticated','public.lat_service_official_options()','EXECUTE') then raise exception 'LAT_REEXAMEN_PRIVILEGES';end if;
end $guard$;
select 'LAT_REEXAMEN_INSTALLE_DONNEES_INCHANGEES' resultat,20 tables_controlees;
commit;
