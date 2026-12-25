\set ON_ERROR_STOP on
\ir roster-optimal-forecast-postgres.sql
\ir ../supabase/dispatch-missed-rotation.sql
\ir ../supabase/dispatch-missed-rotation.sql
-- Full project fixture. Only timed test needs enough time in UTC day. Fresh, non-real routes.
select ((now() at time zone 'UTC')::time between time '05:00' and time '20:00') as dispatch_test \gset
\if :dispatch_test
insert into auth.users values ('00000000-0000-0000-0000-000000000090'),('00000000-0000-0000-0000-000000000091'),('00000000-0000-0000-0000-000000000092');
insert into public.pilots(id,pseudo,is_admin,banned,created_at) values
 ('00000000-0000-0000-0000-000000000090','Dispatch fixture',false,false,now()),
 ('00000000-0000-0000-0000-000000000091','No replacement fixture',false,false,now()),
 ('00000000-0000-0000-0000-000000000092','Reserved fixture',false,false,now());
insert into public.tracker_pilots(pilot_id,state) values ('00000000-0000-0000-0000-000000000090','active'),('00000000-0000-0000-0000-000000000091','active'),('00000000-0000-0000-0000-000000000092','active');
insert into public.lat_assign_qualifications(pilot_id,aircraft_type,active) values
 ('00000000-0000-0000-0000-000000000090','A320',true),('00000000-0000-0000-0000-000000000091','A320',true),('00000000-0000-0000-0000-000000000092','A320',true);
insert into public.aircraft_state(reg,type,location,condition,updated_at) values ('F-DSP1','A320','ZYDA',100,now()-interval '5 hours'),('F-DSP2','A320','ZYDE',100,now()-interval '5 hours'),('F-DSP3','A320','ZYDG',100,now()-interval '5 hours');
insert into public.company_flights(number,dep_airport,arr_airport,dep_utc,block_min,aircraft_type,days) values
 ('LAT9951Q','ZYDA','ZYDB','08:00',30,'A320',array[1,2,3,4,5,6,7]::smallint[]),('LAT9952Q','ZYDB','ZYDA','11:00',30,'A320',array[1,2,3,4,5,6,7]::smallint[]),
 ('LAT9953Q','ZYDA','ZYDC','14:00',35,'A320',array[1,2,3,4,5,6,7]::smallint[]),('LAT9954Q','ZYDE','ZYDF','08:00',30,'A320',array[1,2,3,4,5,6,7]::smallint[]),
 ('LAT9955Q','ZYDG','ZYDH','08:00',30,'A320',array[1,2,3,4,5,6,7]::smallint[]),('LAT9956Q','ZYDG','ZYDI','14:00',35,'A320',array[1,2,3,4,5,6,7]::smallint[]);
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
select public.lat_auto_set_rule('ZYDA','ZYDB','A320',null,45,true);
select public.lat_auto_set_rule('ZYDB','ZYDA','A320',null,45,true);
select public.lat_auto_set_rule('ZYDA','ZYDC','A320',null,45,true);
select public.lat_auto_set_rule('ZYDE','ZYDF','A320',null,45,true);
select public.lat_auto_set_rule('ZYDG','ZYDH','A320',null,45,true);
select public.lat_auto_set_rule('ZYDG','ZYDI','A320',null,45,true);
reset role;
insert into public.lat_auto_occurrences(departure_date,flight_number,departure,arrival,dep_at,arr_at,occupied_from,occupied_until,aircraft_type,source_type,source_at,rule_at,reg,initial_location,initial_state_at,block_min,turn_min,rotation_order)
 select (now() at time zone 'UTC')::date,f.number,f.dep_airport,f.arr_airport,t.dep,t.dep+interval '30 minutes',t.dep-interval '45 minutes',t.dep+interval '75 minutes','A320','A320',f.updated_at,r.updated_at,s.reg,s.location,s.updated_at,30,45,case when f.number='LAT9952Q' then 2 else 1 end
 from public.company_flights f join public.lat_auto_route_rules r on r.departure=f.dep_airport and r.arrival=f.arr_airport and r.aircraft_type='A320'
 join public.aircraft_state s on s.reg=case when f.number in ('LAT9951Q','LAT9952Q') then 'F-DSP1' when f.number='LAT9954Q' then 'F-DSP2' else 'F-DSP3' end
 cross join lateral(select date_trunc('minute',now()+case when f.number='LAT9952Q' then interval '75 minutes' else interval '-4 hours' end) dep)t
 where f.number in ('LAT9951Q','LAT9952Q','LAT9954Q','LAT9955Q');
-- Direct isolated occurrence fixtures must maintain the programme-day counters.
update public.lat_auto_days d set selected_count=(select count(*) from public.lat_auto_occurrences x where x.departure_date=d.departure_date),source_count=greatest(d.source_count,(select count(*) from public.lat_auto_occurrences x where x.departure_date=d.departure_date)) where d.departure_date=(now() at time zone 'UTC')::date;
insert into public.aircraft_bookings(reg,user_id,pseudo,taken_at,until,kind) values('F-DSP3','00000000-0000-0000-0000-000000000092','Fixture',now(),now()+interval '2 hours','vol');
select set_config('fixture.dispatch_fleet',(select md5(string_agg(to_jsonb(x)::text,E'\n' order by reg)) from public.aircraft_state x),false);
select set_config('fixture.dispatch_book',(select md5(string_agg(to_jsonb(x)::text,E'\n' order by reg)) from public.aircraft_bookings x),false);
select set_config('fixture.dispatch_assign',(select md5(string_agg(to_jsonb(x)::text,E'\n' order by flight_number,departure_date)) from public.lat_assignments x),false);
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000090',false);
do $$declare d date:=(now() at time zone 'UTC')::date;p jsonb;q jsonb;b jsonb;
begin
 if public.lat_flex_prepare_today()->>'status'<>'inactive' then raise exception 'Reexamined without voluntary day';end if;
 perform public.lat_flex_calendar(array[d],'ZYDA',true,true);
 p:=public.lat_flex_prepare_today();
 q:=public.lat_service_rotation_today();
 if p->>'status'<>'ready' or p->>'dispatch_reexamined'<>'2' or q->'candidate'->>'flight'<>'LAT9953Q' or q->'candidate'->>'reg'<>'F-DSP1' then raise exception 'No automatic replacement: % %',p,q;end if;
 b:=public.lat_flex_prepare_today();if b->>'window_id'<>p->>'window_id' then raise exception 'Duplicate duty window';end if;
 begin perform public.lat_dispatch_missed_chain('F-DSP1','ZYDA');raise exception 'Private helper exposed';exception when insufficient_privilege then null;end;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000091',false);
do $$declare d date:=(now() at time zone 'UTC')::date; p jsonb;begin
 perform public.lat_flex_calendar(array[d],'ZYDE',true,true);
 p:=public.lat_flex_prepare_today();if p->>'status'<>'empty' then raise exception 'Invented replacement %',p;end if;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000092',false);
do $$declare d date:=(now() at time zone 'UTC')::date; p jsonb;begin
 perform public.lat_flex_calendar(array[d],'ZYDG',true,true);
 p:=public.lat_flex_prepare_today();if p->>'status' not in('busy','empty') then raise exception 'Reserved aircraft stolen %',p;end if;
end $$;
reset role;
do $$begin
 if exists(select 1 from public.lat_auto_occurrences where flight_number in ('LAT9951Q','LAT9952Q')) or (select count(*) from public.lat_programme_cancellations where flight_number in ('LAT9951Q','LAT9952Q') and cancelled_by is null)<>2 then raise exception 'Missed chain not archived exactly';end if;
 if (select count(*) from public.lat_auto_occurrences where flight_number in ('LAT9954Q','LAT9955Q'))<>2 or exists(select 1 from public.lat_programme_cancellations where flight_number in ('LAT9954Q','LAT9955Q')) then raise exception 'No-replacement or reserved state mutated';end if;
 if (select md5(string_agg(to_jsonb(x)::text,E'\n' order by reg)) from public.aircraft_state x) is distinct from current_setting('fixture.dispatch_fleet') or
 (select md5(string_agg(to_jsonb(x)::text,E'\n' order by reg)) from public.aircraft_bookings x) is distinct from current_setting('fixture.dispatch_book') or
 (select md5(string_agg(to_jsonb(x)::text,E'\n' order by flight_number,departure_date)) from public.lat_assignments x) is distinct from current_setting('fixture.dispatch_assign') then raise exception 'Aircraft/booking/assignment mutation';end if;
 if exists(select 1 from public.lat_auto_occurrences where flight_number='LAT9953Q') then raise exception 'Forecast created actual schedule before confirmation';end if;
end $$;
\echo PASS automatic missed chain archive, real catalogue forecast only, idempotent slot, no replacement rolls back, active reservation preserved, no assignment or fleet mutation, no private access.
-- Strong negative proofs: an observed or consigned flight, a reservation of another pilot,
-- or a future planned assignment can never be released by a different pilot.
insert into auth.users select ('00000000-0000-0000-0000-'||lpad(g::text,12,'0'))::uuid from generate_series(93,98)g;
insert into public.pilots(id,pseudo,is_admin,banned,created_at)
 select id,'Dispatch protection fixture',false,false,now() from auth.users where id::text like '%00000000009_' and right(id::text,2)::int between 93 and 98;
insert into public.tracker_pilots(pilot_id,state) select id,'active' from public.pilots where id::text like '%00000000009_' and right(id::text,2)::int between 93 and 98;
insert into public.lat_assign_qualifications(pilot_id,aircraft_type,active) select id,'A320',true from public.pilots where id::text like '%00000000009_' and right(id::text,2)::int between 93 and 98;
insert into public.aircraft_state(reg,type,location,condition,updated_at) values
 ('F-DSP4','A320','ZKDA',100,now()-interval '5 hours'),
 ('F-DSP5','A320','ZKDB',100,now()-interval '5 hours'),
 ('F-DSP6','A320','ZKDC',100,now()-interval '5 hours'),
 ('F-DSP7','A320','ZKDD',100,now()-interval '5 hours');
insert into public.company_flights(number,dep_airport,arr_airport,dep_utc,block_min,aircraft_type,days) values
 ('LAT9961Q','ZKDA','ZKDX','08:00',30,'A320',array[1,2,3,4,5,6,7]::smallint[]),('LAT9962Q','ZKDA','ZKDY','14:00',30,'A320',array[1,2,3,4,5,6,7]::smallint[]),
 ('LAT9963Q','ZKDB','ZKDX','08:00',30,'A320',array[1,2,3,4,5,6,7]::smallint[]),('LAT9964Q','ZKDB','ZKDY','14:00',30,'A320',array[1,2,3,4,5,6,7]::smallint[]),
 ('LAT9965Q','ZKDC','ZKDZ','08:00',30,'A320',array[1,2,3,4,5,6,7]::smallint[]),('LAT9966Q','ZKDZ','ZKDC','11:00',30,'A320',array[1,2,3,4,5,6,7]::smallint[]),('LAT9967Q','ZKDC','ZKDX','18:00',30,'A320',array[1,2,3,4,5,6,7]::smallint[]),
 ('LAT9968Q','ZKDD','ZKDX','08:00',30,'A320',array[1,2,3,4,5,6,7]::smallint[]),('LAT9969Q','ZKDD','ZKDY','14:00',30,'A320',array[1,2,3,4,5,6,7]::smallint[]);
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
select public.lat_auto_set_rule(f.dep_airport,f.arr_airport,'A320',null,45,true) from public.company_flights f where f.number like 'LAT996_Q';
reset role;
insert into public.lat_auto_occurrences(departure_date,flight_number,departure,arrival,dep_at,arr_at,occupied_from,occupied_until,aircraft_type,source_type,source_at,rule_at,reg,initial_location,initial_state_at,block_min,turn_min,rotation_order)
 select (now() at time zone 'UTC')::date,f.number,f.dep_airport,f.arr_airport,t.dep,t.dep+interval '30 minutes',t.dep-interval '45 minutes',t.dep+interval '75 minutes','A320','A320',f.updated_at,r.updated_at,s.reg,s.location,s.updated_at,30,45,case when f.number='LAT9966Q' then 2 when f.number='LAT9967Q' then 3 else 1 end
 from public.company_flights f join public.lat_auto_route_rules r on r.departure=f.dep_airport and r.arrival=f.arr_airport and r.aircraft_type='A320'
 join public.aircraft_state s on s.reg=case when f.number='LAT9961Q' then 'F-DSP4' when f.number='LAT9963Q' then 'F-DSP5' when f.number in ('LAT9965Q','LAT9966Q','LAT9967Q') then 'F-DSP6' else 'F-DSP7' end
 cross join lateral(select date_trunc('minute',now()+case when f.number='LAT9966Q' then interval '75 minutes' when f.number='LAT9967Q' then interval '210 minutes' else interval '-4 hours' end)dep)t
 where f.number in ('LAT9961Q','LAT9963Q','LAT9965Q','LAT9966Q','LAT9967Q','LAT9968Q')
 and (now() at time zone 'UTC')::time<time '20:00';
update public.lat_auto_days d set selected_count=(select count(*) from public.lat_auto_occurrences x where x.departure_date=d.departure_date),source_count=greatest(d.source_count,(select count(*) from public.lat_auto_occurrences x where x.departure_date=d.departure_date)) where d.departure_date=(now() at time zone 'UTC')::date;
-- Exact consigned flight and even a stale but matched airborne observation protect the record.
insert into public.aircraft_log(reg,kind,user_id,at,callsign,dep,arr,minutes) values('F-DSP4','vol','00000000-0000-0000-0000-000000000093',now()-interval '3 hours','LAT9961Q','ZKDA','ZKDX',30);
insert into public.lat_discord_airborne(departure_date,flight_number,dep_at,reg,pilot_id,seen_at)
 select departure_date,flight_number,dep_at,reg,'00000000-0000-0000-0000-000000000094',now()-interval '3 hours' from public.lat_auto_occurrences where flight_number='LAT9963Q';
-- A separate pilot's official assignment, even after its time, is not touched.
insert into public.lat_assign_availability(pilot_id,departure,starts_at,ends_at,active) values
 ('00000000-0000-0000-0000-000000000097','ZKDD',now()-interval '6 hours',now()-interval '2 hours',true);
alter table public.lat_assignments disable trigger lat_auto_assignment_guard;
insert into public.lat_assignments(flight_number,departure_date,departure,arrival,aircraft_type,dep_at,arr_at,occupied_from,occupied_until,reg,pilot_id,availability_id,state_at,programme_at,qualification_at,state)
 select o.flight_number,o.departure_date,o.departure,o.arrival,o.aircraft_type,o.dep_at,o.arr_at,o.occupied_from,o.occupied_until,o.reg,v.pilot_id,v.id,now(),now(),now(),'planned'
 from public.lat_auto_occurrences o join public.lat_assign_availability v on v.pilot_id='00000000-0000-0000-0000-000000000097' and v.departure='ZKDD' where o.flight_number='LAT9968Q';
alter table public.lat_assignments enable trigger lat_auto_assignment_guard;
set role authenticated;
do $$declare d date:=(now() at time zone 'UTC')::date; p jsonb; k text; base text; id text;
begin
 for k,base in select * from (values('93','ZKDA'),('94','ZKDB'),('96','ZKDD'),('98','ZYDG')) x loop
  id:='00000000-0000-0000-0000-0000000000'||k;
  perform set_config('request.jwt.claim.sub',id,false);
  perform public.lat_flex_calendar(array[d],base,true,true);
  p:=public.lat_flex_prepare_today();
  if p->>'status'<>'empty' then raise exception 'Protected aircraft released % %',k,p;end if;
 end loop;
 perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000095',false);
 perform public.lat_flex_calendar(array[d],'ZKDC',true,true);
 p:=public.lat_flex_prepare_today();
 if p->>'status'<>'ready' or p->>'dispatch_reexamined'<>'2' or public.lat_service_rotation_today()->'candidate'->>'flight'<>'LAT9967Q' then raise exception 'Independent future departure not preserved % %',p,public.lat_service_rotation_today();end if;
end $$;
reset role;
do $$begin
 if (select count(*) from public.lat_auto_occurrences where flight_number in ('LAT9961Q','LAT9963Q','LAT9967Q','LAT9968Q','LAT9955Q'))<>5 then raise exception 'Protected or future flight removed';end if;
 if exists(select 1 from public.lat_auto_occurrences where flight_number in ('LAT9965Q','LAT9966Q')) or (select count(*) from public.lat_programme_cancellations where flight_number in ('LAT9965Q','LAT9966Q'))<>2 then raise exception 'Future-independent prefix not reexamined';end if;
end $$;
\echo PASS flight log, matched airborne, other pilot reservation/assignment protected and future independent departure remains official.

\else
\echo Skip timed fixture outside 05–20 UTC; installation guards still checked.
\endif
