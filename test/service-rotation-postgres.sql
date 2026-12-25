\set ON_ERROR_STOP on
\ir discord-official-board-postgres.sql
\ir ../supabase/service-rotation-complete.sql
\ir ../supabase/service-rotation-complete.sql
-- Fresh fixture with no pre-existing independent programme or reservations.
insert into auth.users values ('00000000-0000-0000-0000-000000000077'),('00000000-0000-0000-0000-000000000078');
insert into public.pilots(id,pseudo,is_admin,banned,created_at)
values ('00000000-0000-0000-0000-000000000077','Fixture full service',false,false,now()),
('00000000-0000-0000-0000-000000000078','Fixture widebody service',false,false,now());
insert into public.tracker_pilots(pilot_id,state) values ('00000000-0000-0000-0000-000000000077','active'),('00000000-0000-0000-0000-000000000078','active');
insert into public.aircraft_state(reg,type,location,condition,updated_at) values
 ('F-FULL','A320','ZYAA',100,now()),('F-FULW','B38M','ZYAA',100,now()),('F-FULB','A359','ZYAA',100,now());
insert into public.company_flights(number,dep_airport,arr_airport,dep_utc,block_min,aircraft_type,days) values
 ('LAT9871','ZYAA','ZYAB','08:00',20,'A320',array[1,2,3,4,5,6,7]::smallint[]),
 ('LAT9872','ZYAB','ZYAA','10:00',20,'A320',array[1,2,3,4,5,6,7]::smallint[]),
 ('LAT9873','ZYAA','ZYAC','12:00',20,'A320',array[1,2,3,4,5,6,7]::smallint[]),
 ('LAT9874','ZYAC','ZYAA','14:00',20,'A320',array[1,2,3,4,5,6,7]::smallint[]),
 ('LAT9875','ZYAA','ZYAD','20:00',420,'A359',array[1,2,3,4,5,6,7]::smallint[]);
insert into public.lat_assign_qualifications(pilot_id,aircraft_type,active) values ('00000000-0000-0000-0000-000000000077','A320',true),('00000000-0000-0000-0000-000000000078','A359',true);
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
select public.lat_auto_set_limits(8,720,45);
select public.lat_auto_set_assign_mode(true);
select public.lat_auto_set_rule('ZYAA','ZYAB','A320',null,45,true);
select public.lat_auto_set_rule('ZYAB','ZYAA','A320',null,45,true);
select public.lat_auto_set_rule('ZYAA','ZYAC','A320',null,45,true);
select public.lat_auto_set_rule('ZYAC','ZYAA','A320',null,45,true);
select public.lat_auto_set_rule('ZYAA','ZYAD','A359',null,120,true);
reset role;
select ((now() at time zone 'UTC')::time < time '16:00') as run_rotation \gset
\if :run_rotation
insert into public.lat_assign_availability(pilot_id,departure,starts_at,ends_at,active)
 values('00000000-0000-0000-0000-000000000077','ZYAA',now(),now()+interval '8 hours',true),
 ('00000000-0000-0000-0000-000000000078','ZYAA',now(),now()+interval '14 hours',true);
select set_config('fixture.rotation37_assign',(select count(*)::text from public.lat_assignments),false);
select set_config('fixture.rotation37_occ',(select count(*)::text from public.lat_auto_occurrences),false);
select set_config('fixture.rotation37_book',(select count(*)::text from public.aircraft_bookings),false);
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000077',false);
do $$declare p jsonb; e jsonb; previous jsonb; begin
 p:=public.lat_service_rotation_today();
 if p->>'status'<>'ready' or jsonb_array_length(p->'rows')<2 then raise exception 'Missing whole service %',p;end if;
 for e in select value from jsonb_array_elements(p->'rows') loop
  if e->>'reg'<>'F-FULL' or e->>'type'<>'A320' or e->>'status'<>'forecast' or (previous is not null and (e->>'departure'<>previous->>'arrival' or (e->>'dep_at')::timestamptz<(previous->>'occupied_until')::timestamptz+interval '45 minutes')) then raise exception 'Unsafe preview %',p;end if;
  previous:=e;
 end loop;
 perform set_config('fixture.rotation37_first',p::text,false);
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000078',false);
do $$declare p jsonb;begin p:=public.lat_service_rotation_today();
 if p->>'status'<>'ready' or jsonb_array_length(p->'rows')<>1 or p->'candidate'->>'type'<>'A359' or p->'candidate'->>'reg'<>'F-FULB' then raise exception 'Widebody qualification not honored %',p;end if;
end $$;
reset role;
do $$begin if (select count(*) from public.lat_assignments)<>current_setting('fixture.rotation37_assign')::int or (select count(*) from public.lat_auto_occurrences)<>current_setting('fixture.rotation37_occ')::int or (select count(*) from public.aircraft_bookings)<>current_setting('fixture.rotation37_book')::int then raise exception 'Preview mutated records';end if;end$$;
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000077',false);
do $$declare p jsonb:=current_setting('fixture.rotation37_first')::jsonb;q jsonb;begin
 if public.lat_late_confirm(p->>'departure',(p->>'after')::timestamptz,p->'candidate')->>'status'<>'official' then raise exception 'First sector confirmation missing';end if;
 q:=public.lat_service_rotation_today();
 if q->>'status'<>'assigned' or jsonb_array_length(q->'rows')<1 or q ? 'candidate' then raise exception 'Forecast after assignment missing/second premature %',q;end if;
 if q->'rows'->0->>'departure'<>p->'candidate'->>'arrival' then raise exception 'Discontinuous actual anchor';end if;
 begin perform public.lat_late_confirm(q->'rows'->0->>'departure',(q->'rows'->0->>'dep_at')::timestamptz,q->'rows'->0);raise exception 'Projected sector before real arrival';exception when serialization_failure then null;end;
end $$;
reset role;
do $$begin if (select count(*) from public.lat_assignments)<>current_setting('fixture.rotation37_assign')::int+1 or (select count(*) from public.lat_auto_occurrences)<>current_setting('fixture.rotation37_occ')::int+1 or (select count(*) from public.aircraft_bookings)<>current_setting('fixture.rotation37_book')::int then raise exception 'Extra assignment/reservation';end if;end$$;
-- Existing dated rotation: reuse the programme rather than create a supplement.
insert into auth.users values ('00000000-0000-0000-0000-000000000079');
insert into public.pilots(id,pseudo,is_admin,banned,created_at) values ('00000000-0000-0000-0000-000000000079','Official roster fixture',false,false,now());
insert into public.tracker_pilots(pilot_id,state) values ('00000000-0000-0000-0000-000000000079','active');
insert into public.lat_assign_qualifications(pilot_id,aircraft_type,active) values ('00000000-0000-0000-0000-000000000079','B738',true);
insert into public.aircraft_state(reg,type,location,condition,updated_at) values ('F-OFCL','B738','ZYBA',100,now());
insert into public.company_flights(number,dep_airport,arr_airport,dep_utc,block_min,aircraft_type,days) values
 ('LAT9876','ZYBA','ZYBB','08:00',30,'B738',array[1,2,3,4,5,6,7]::smallint[]),('LAT9877','ZYBB','ZYBA','11:00',30,'B738',array[1,2,3,4,5,6,7]::smallint[]);
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
select public.lat_auto_set_rule('ZYBA','ZYBB','B738',null,45,true);
select public.lat_auto_set_rule('ZYBB','ZYBA','B738',null,45,true);
reset role;
insert into public.lat_assign_availability(pilot_id,departure,starts_at,ends_at,active) values('00000000-0000-0000-0000-000000000079','ZYBA',now(),now()+interval '8 hours',true);
insert into public.lat_auto_occurrences(departure_date,flight_number,departure,arrival,dep_at,arr_at,occupied_from,occupied_until,aircraft_type,source_type,source_at,rule_at,reg,initial_location,initial_state_at,block_min,turn_min,rotation_order)
 select (now() at time zone 'UTC')::date,f.number,f.dep_airport,f.arr_airport,t.dep,t.dep+interval '30 minutes',t.dep-interval '45 minutes',t.dep+interval '75 minutes','B738','B738',f.updated_at,r.updated_at,'F-OFCL','ZYBA',s.updated_at,30,45,case when f.number='LAT9876' then 1 else 2 end
 from public.company_flights f join public.lat_auto_route_rules r on r.departure=f.dep_airport and r.arrival=f.arr_airport and r.aircraft_type='B738'
 cross join public.aircraft_state s cross join lateral(select date_trunc('minute',now()+case when f.number='LAT9876' then interval '75 minutes' else interval '195 minutes' end) dep)t
 where f.number in('LAT9876','LAT9877') and s.reg='F-OFCL';
select set_config('fixture.rotation37_official',(select count(*)::text from public.lat_auto_occurrences),false);
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000079',false);
do $$declare p jsonb;q jsonb;begin
 p:=public.lat_service_rotation_today();
 if p->>'operation'<>'claim' or p->'candidate'->>'flight'<>'LAT9876' or jsonb_array_length(p->'rows')<>2 then raise exception 'Official full service unavailable %',p;end if;
 begin perform public.lat_service_claim_official(jsonb_set(p->'candidate','{reg}','"F-WRONG"'));raise exception 'Tampering accepted';exception when serialization_failure then null;end;
 if public.lat_service_claim_official(p->'candidate')->>'status'<>'official' then raise exception 'Claim failed';end if;
 q:=public.lat_service_rotation_today();if q->>'status'<>'assigned' or q->'rows'->0->>'flight'<>'LAT9877' or q ? 'candidate' then raise exception 'Official chain not retained %',q;end if;
end $$;
reset role;
do $$begin if (select count(*) from public.lat_auto_occurrences)<>current_setting('fixture.rotation37_official')::int or exists(select 1 from public.lat_assignments where flight_number='LAT9877') or exists(select 1 from public.aircraft_bookings where reg='F-OFCL') then raise exception 'Claim duplicated program or prematurely assigned/booked';end if;end$$;
\else
\echo Skip same-day fixture after 16 UTC (do not skip migration/privilege checks)
\endif
set role anon;
do $$begin begin perform public.lat_service_rotation_today();raise exception 'Anonymous rotation disclosed';exception when insufficient_privilege then null;end;end$$;
reset role;
\echo PASS full-service forecast with actual anchor, all qualified aircraft, no premature reservations, no foreign access.
