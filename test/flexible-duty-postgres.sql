\set ON_ERROR_STOP on
\ir service-rotation-postgres.sql
\ir ../supabase/flexible-duty.sql
\ir ../supabase/flexible-duty.sql
-- Bounded service is derived only after opt-in; fixture aircraft and routes,
-- never a real production schedule.
insert into auth.users values ('00000000-0000-0000-0000-000000000080'),('00000000-0000-0000-0000-000000000081'),('00000000-0000-0000-0000-000000000082');
insert into public.pilots(id,pseudo,is_admin,banned,created_at) values
 ('00000000-0000-0000-0000-000000000080','Flexible fixture',false,false,now()),
 ('00000000-0000-0000-0000-000000000081','Rest fixture',false,false,now()),
 ('00000000-0000-0000-0000-000000000082','No candidate fixture',false,false,now());
insert into public.tracker_pilots(pilot_id,state) values ('00000000-0000-0000-0000-000000000080','active'),('00000000-0000-0000-0000-000000000081','active'),('00000000-0000-0000-0000-000000000082','active');
insert into public.lat_assign_qualifications(pilot_id,aircraft_type,active) values
 ('00000000-0000-0000-0000-000000000080','A320',true),('00000000-0000-0000-0000-000000000081','B77W',true);
insert into public.aircraft_state(reg,type,location,condition,updated_at) values ('F-FLEX','A320','ZYFA',100,now()),('F-FLRW','B77W','ZYFC',100,now()),('F-FLRP','B77W','ZYFC',100,now());
insert into public.company_flights(number,dep_airport,arr_airport,dep_utc,block_min,aircraft_type,days) values
 ('LAT9881','ZYFA','ZYFB','08:00',20,'A320',array[1,2,3,4,5,6,7]::smallint[]),('LAT9882','ZYFB','ZYFA','11:00',20,'A320',array[1,2,3,4,5,6,7]::smallint[]),
 ('LAT9883','ZYFC','ZYFD','20:00',420,'B77W',array[1,2,3,4,5,6,7]::smallint[]);
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
select public.lat_auto_set_rule('ZYFA','ZYFB','A320',null,45,true);
select public.lat_auto_set_rule('ZYFB','ZYFA','A320',null,45,true);
select public.lat_auto_set_rule('ZYFC','ZYFD','B77W',null,120,true);
reset role;
select ((now() at time zone 'UTC')::time < time '08:00') as run_flex \gset
\if :run_flex
insert into public.lat_assign_availability(pilot_id,departure,starts_at,ends_at,active)
 values('00000000-0000-0000-0000-000000000080','ZYFA',now()+interval '10 minutes',now()+interval '3 hours',true),
 ('00000000-0000-0000-0000-000000000082','ZYZZ',now()+interval '10 minutes',now()+interval '3 hours',true);
select set_config('fixture.flex_old',(select id::text from public.lat_assign_availability where pilot_id='00000000-0000-0000-0000-000000000080'),false);
select set_config('fixture.flex_nocandidate',(select id::text from public.lat_assign_availability where pilot_id='00000000-0000-0000-0000-000000000082'),false);
select set_config('fixture.flex_assign',(select count(*)::text from public.lat_assignments),false);
select set_config('fixture.flex_occ',(select count(*)::text from public.lat_auto_occurrences),false);
select set_config('fixture.flex_book',(select count(*)::text from public.aircraft_bookings),false);
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000080',false);
do $$declare d date:=(now() at time zone 'UTC')::date;p jsonb; q jsonb;begin
 if public.lat_flex_prepare_today()->>'status'<>'inactive' then raise exception 'Automatic without declaration';end if;
 p:=public.lat_flex_calendar(array[d,d+1],'ZYFA',true,true);
 if not (p->>'active')::boolean or jsonb_array_length(p->'days')<>2 then raise exception 'Flexible days lost %',p;end if;
 p:=public.lat_flex_prepare_today();
 if p->>'status'<>'ready' or p->>'origin'<>'ZYFA' then raise exception 'No flexible service %',p;end if;
 q:=public.lat_flex_prepare_today();if q->>'window_id'<>p->>'window_id' then raise exception 'Duplicate generated slot % %',p,q;end if;
 perform set_config('fixture.flex_new',p->>'window_id',false);
end $$;
reset role;
do $$begin
 if exists(select 1 from public.lat_assign_availability where id=current_setting('fixture.flex_old')::bigint and active) then raise exception 'Old authorized unassigned slot not archived';end if;
 if not exists(select 1 from public.lat_assign_availability where id=current_setting('fixture.flex_new')::bigint and active and ends_at-starts_at<=interval '16 hours') then raise exception 'Generated slot missing/too long';end if;
 if (select count(*) from public.lat_assignments)<>current_setting('fixture.flex_assign')::int or (select count(*) from public.lat_auto_occurrences)<>current_setting('fixture.flex_occ')::int or (select count(*) from public.aircraft_bookings)<>current_setting('fixture.flex_book')::int then raise exception 'Flex preparation assigned, reserved or created programme';end if;
end $$;
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000082',false);
do $$declare d date:=(now() at time zone 'UTC')::date; p jsonb;begin
 p:=public.lat_flex_calendar(array[d],'ZYZZ',true,true);
 if jsonb_array_length(p->'days')<>1 then raise exception 'Other pilot days leaked';end if;
 p:=public.lat_flex_prepare_today();if p->>'status'<>'empty' then raise exception 'Unqualified pilot offered service %',p;end if;
end $$;
reset role;
do $$begin if not exists(select 1 from public.lat_assign_availability where id=current_setting('fixture.flex_nocandidate')::bigint and active) then raise exception 'No candidate destroyed manual availability';end if;end $$;
-- Previous duty with no arrival proof is not treated as rest. After the
-- exact observed report, a widebody night service can start only after rest.
insert into public.lat_assign_availability(pilot_id,departure,starts_at,ends_at,active)
 select '00000000-0000-0000-0000-000000000081','ZYFE',((now() at time zone 'UTC')::date-1+time '09:00') at time zone 'UTC',((now() at time zone 'UTC')::date-1+time '23:00') at time zone 'UTC',true;
alter table public.lat_assignments disable trigger lat_auto_assignment_guard;
insert into public.lat_assignments(flight_number,departure_date,departure,arrival,aircraft_type,dep_at,arr_at,occupied_from,occupied_until,reg,pilot_id,availability_id,state_at,programme_at,qualification_at,state)
 select 'LAT9884',d,'ZYFE','ZYFC','B77W',(d+time '10:00') at time zone 'UTC',(d+time '20:00') at time zone 'UTC',(d+time '09:15') at time zone 'UTC',(d+time '22:00') at time zone 'UTC','F-FLRP',v.pilot_id,v.id,now(),now(),now(),'planned'
 from public.lat_assign_availability v cross join lateral(select (now() at time zone 'UTC')::date-1 d)x where v.pilot_id='00000000-0000-0000-0000-000000000081';
alter table public.lat_assignments enable trigger lat_auto_assignment_guard;
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000081',false);
do $$declare d date:=(now() at time zone 'UTC')::date;p jsonb;begin
 perform public.lat_flex_calendar(array[d],'ZYFE',true,true);
 p:=public.lat_flex_prepare_today();if p->>'status'<>'review' then raise exception 'Unknown arrival accepted %',p;end if;
end $$;
reset role;
insert into public.aircraft_log(reg,kind,user_id,at,callsign,dep,arr,minutes) values('F-FLRP','vol','00000000-0000-0000-0000-000000000081',now()-interval '30 minutes','LAT9884','ZYFE','ZYFC',600);
set role authenticated;
do $$declare p jsonb;q jsonb;r jsonb;begin
 p:=public.lat_flex_read();r:=p->'rest';
 if r->>'status'<>'ready' or (r->>'rest_minutes')::int<840 or (r->>'ready_at')::timestamptz<now()+interval '13 hours' then raise exception 'Rest after long duty not conservative %',r;end if;
 p:=public.lat_flex_prepare_today();
 if p->>'status'='ready' then
  q:=public.lat_service_rotation_today();
  if p->>'origin'<>'ZYFC' or q->'candidate'->>'reg' not in('F-FLRW','F-FLRP') or (q->'candidate'->>'occupied_from')::timestamptz<(r->>'ready_at')::timestamptz then raise exception 'New duty too early/wrong origin % %',p,q;end if;
 elsif p->>'status'<>'rest' then raise exception 'Invalid status after rest %',p;
 end if;
end $$;
reset role;
\else
\echo Skip timed fixture after 08 UTC; migration guards still executed
\endif
set role anon;
do $$begin begin perform public.lat_flex_read();raise exception 'Anon got private days';exception when insufficient_privilege then null;end;end$$;
reset role;
\echo PASS flexible availability, idempotent bounded service, preserved existing rows on failure, verified rest and origin, private authorization.
