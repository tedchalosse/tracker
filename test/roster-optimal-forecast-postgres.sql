\set ON_ERROR_STOP on
\ir return-to-preview-postgres.sql
\ir ../supabase/roster-optimal-forecast.sql
\ir ../supabase/roster-optimal-forecast.sql
-- Deterministic isolated fixtures, not a company schedule.
insert into auth.users values ('00000000-0000-0000-0000-000000000084'),('00000000-0000-0000-0000-000000000085');
insert into public.pilots(id,pseudo,is_admin,banned,created_at) values
 ('00000000-0000-0000-0000-000000000084','Optimal qualified crew',false,false,now()),
 ('00000000-0000-0000-0000-000000000085','B738 only fixture',false,false,now());
insert into public.tracker_pilots(pilot_id,state) values ('00000000-0000-0000-0000-000000000084','active'),('00000000-0000-0000-0000-000000000085','active');
insert into public.lat_assign_qualifications(pilot_id,aircraft_type,active) values
 ('00000000-0000-0000-0000-000000000084','A319',true),('00000000-0000-0000-0000-000000000084','B38M',true),('00000000-0000-0000-0000-000000000084','B77W',true),
 ('00000000-0000-0000-0000-000000000085','B738',true);
insert into public.aircraft_state(reg,type,location,condition,updated_at) values
 ('F-Q319','A319','ZYQA',100,now()),('F-QMAX','B38M','ZYQA',100,now()),('F-Q77','B77W','ZYQA',100,now()),('F-Q350','A359','ZYQA',100,now()),('F-Q738','B738','ZYQG',100,now());
insert into public.company_flights(number,dep_airport,arr_airport,dep_utc,block_min,aircraft_type,days) values
 ('LAT9691','ZYQA','ZYQC','08:00',45,'A319',array[1,2,3,4,5,6,7]::smallint[]),('LAT9692','ZYQC','ZYQA','11:00',45,'A319',array[1,2,3,4,5,6,7]::smallint[]),
 ('LAT9693','ZYQA','ZYQD','08:00',60,'B38M',array[1,2,3,4,5,6,7]::smallint[]),('LAT9694','ZYQD','ZYQA','11:00',60,'B38M',array[1,2,3,4,5,6,7]::smallint[]),
 ('LAT9695','ZYQA','ZYQE','14:00',60,'B38M',array[1,2,3,4,5,6,7]::smallint[]),('LAT9696','ZYQE','ZYQA','17:00',60,'B38M',array[1,2,3,4,5,6,7]::smallint[]),
 ('LAT9697','ZYQA','ZYQB','09:00',480,'B77W',array[1,2,3,4,5,6,7]::smallint[]),('LAT9698','ZYQB','ZYQA','09:00',480,'B77W',array[1,2,3,4,5,6,7]::smallint[]),
 ('LAT9699','ZYQA','ZYQF','08:00',600,'A359',array[1,2,3,4,5,6,7]::smallint[]),
 ('LAT9681','ZYQG','ZYQH','08:00',100,'B738',array[1,2,3,4,5,6,7]::smallint[]),('LAT9682','ZYQH','ZYQG','12:00',100,'B738',array[1,2,3,4,5,6,7]::smallint[]);
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
select public.lat_auto_set_rule('ZYQA','ZYQC','A319',null,45,true);
select public.lat_auto_set_rule('ZYQC','ZYQA','A319',null,45,true);
select public.lat_auto_set_rule('ZYQA','ZYQD','B38M',null,45,true);
select public.lat_auto_set_rule('ZYQD','ZYQA','B38M',null,45,true);
select public.lat_auto_set_rule('ZYQA','ZYQE','B38M',null,45,true);
select public.lat_auto_set_rule('ZYQE','ZYQA','B38M',null,45,true);
select public.lat_auto_set_rule('ZYQA','ZYQB','B77W',null,120,true);
select public.lat_auto_set_rule('ZYQB','ZYQA','B77W',null,120,true);
select public.lat_auto_set_rule('ZYQA','ZYQF','A359',null,120,true);
select public.lat_auto_set_rule('ZYQG','ZYQH','B738',null,45,true);
select public.lat_auto_set_rule('ZYQH','ZYQG','B738',null,45,true);
reset role;
-- A flight programmed before the forecast interval, but not assigned or flown:
-- it must not magically relocate the available widebody from its known parking.
insert into public.lat_auto_days(departure_date,selected_count,source_count,ready_aircraft,settings_snapshot) values(((now()+interval '1 hour') at time zone 'UTC')::date,0,0,1,'{}') on conflict do nothing;
insert into public.lat_auto_occurrences(departure_date,flight_number,departure,arrival,dep_at,arr_at,occupied_from,occupied_until,aircraft_type,source_type,source_at,rule_at,reg,initial_location,initial_state_at,block_min,turn_min,rotation_order)
 select (t.dep at time zone 'UTC')::date,f.number,f.dep_airport,f.arr_airport,t.dep,t.dep+interval '8 hours',t.dep-interval '45 minutes',t.dep+interval '10 hours','B77W','B77W',f.updated_at,r.updated_at,'F-Q77','ZYQA',s.updated_at,480,120,1
 from public.company_flights f join public.lat_auto_route_rules r on r.departure=f.dep_airport and r.arrival=f.arr_airport and r.aircraft_type='B77W'
 cross join public.aircraft_state s cross join lateral(select date_trunc('minute',now()+interval '1 hour') dep)t
 where f.number='LAT9697' and s.reg='F-Q77';
select set_config('fixture.optday',((now() at time zone 'UTC')::date+7)::text,false);
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000084',false);
do $$declare d date:=current_setting('fixture.optday')::date;begin perform public.lat_flex_calendar(array[d,d+1,d+2,d+3],'ZYQA',true,true);end$$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000085',false);
select public.lat_flex_calendar(array[current_setting('fixture.optday')::date],'ZYQG',true,true);
reset role;
select set_config('fixture.optstate',(select jsonb_build_array((select count(*) from public.lat_assignments),(select count(*) from public.aircraft_bookings),(select count(*) from public.lat_auto_occurrences),(select md5(coalesce(string_agg(to_jsonb(x)::text,'' order by x.reg),'')) from public.aircraft_state x),(select to_jsonb(x) from public.lat_crew_rosters x where singleton))::text),false);
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
do $$declare d date:=current_setting('fixture.optday')::date;p jsonb;rows jsonb;first jsonb;next jsonb;begin
 p:=public.lat_roster_preview(d,d+3);
 select coalesce(jsonb_agg(x.value order by x.value->>'dep_at'),'[]') into rows from jsonb_array_elements(p->'rows') x where x.value->>'reg' in ('F-Q319','F-QMAX','F-Q77','F-Q350');
 first:=rows->0;next:=rows->1;
 if first->>'flight'<>'LAT9697' or next->>'flight'<>'LAT9698' or next->>'departure'<>'ZYQB' or next->>'date'<>(d+1)::text then raise exception 'Long haul or away-base continuity missing %',rows;end if;
 if ((next->>'presentation')::timestamptz-(first->>'release_at')::timestamptz)<interval '14 hours' then raise exception 'Long-haul rest violated %',rows;end if;
 if (select count(*) from jsonb_array_elements(rows) x where x.value->>'type'='B38M' and x.value->>'date'=(d+2)::text)<>4 then raise exception 'The four-sector MAX service not selected %',rows;end if;
 if exists(select 1 from jsonb_array_elements(rows) x where x.value->>'type'='A359') then raise exception 'Unqualified model offered %',rows;end if;
 if (select count(*) from jsonb_array_elements(p->'rows') x where x.value->>'reg'='F-Q738')<>2 then raise exception 'Qualified B738 not considered %',p;end if;
end$$;
reset role;
do $$declare p jsonb;begin
 p:=jsonb_build_array((select count(*) from public.lat_assignments),(select count(*) from public.aircraft_bookings),(select count(*) from public.lat_auto_occurrences),(select md5(coalesce(string_agg(to_jsonb(x)::text,'' order by x.reg),'')) from public.aircraft_state x),(select to_jsonb(x) from public.lat_crew_rosters x where singleton));
 if p is distinct from current_setting('fixture.optstate')::jsonb then raise exception 'Forecast changed operational records or published roster';end if;
end$$;
\echo PASS all qualified fleet, long-haul return from projected arrival with rest, four-sector 737 MAX, B738, no unqualified model or writes.