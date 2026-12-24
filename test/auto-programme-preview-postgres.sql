\set ON_ERROR_STOP on
-- PostgreSQL disposable database only, no production data.
create role anon nologin;
create role authenticated nologin;
create schema auth;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$
 select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
$$;
grant usage on schema auth to authenticated,anon;
grant execute on function auth.uid() to authenticated,anon;
create publication supabase_realtime;
\ir ../supabase/chat.sql
insert into auth.users select ('00000000-0000-0000-0000-'||lpad(g::text,12,'0'))::uuid from generate_series(1,4) g;
insert into public.pilots(id,pseudo,is_admin,banned,created_at)
 select id,'Fixture '||right(id::text,1),right(id::text,1)='1',false,now() from auth.users;
\ir ../supabase/tracker-pilots.sql
update public.tracker_pilots set state='active';
\ir ../supabase/avions.sql
\ir ../supabase/hangar.sql
\ir ../supabase/vols.sql
\ir ../supabase/assignment-preview.sql
\ir ../supabase/auto-programme-preview.sql
\ir ../supabase/auto-programme-preview.sql
delete from public.aircraft_state;
insert into public.aircraft_state(reg,type,location,condition,updated_at) values
 ('F-A350','A359','LFPG',95,now()),('F-A320','A320','LFPG',92,now()),('F-A319','A319','LFQQ',95,now()),
 ('F-STALE','A320','LFQQ',96,now()-interval '2 days'),('F-GRND','A320','LFQQ',55,now()),('F-BUSY','A320','LFQQ',95,now());
insert into public.aircraft_bookings(reg,user_id,pseudo,taken_at,until,kind)
 values('F-BUSY','00000000-0000-0000-0000-000000000004','Fixture',now(),now()+interval '2 hours','maintenance');
insert into public.company_flights(number,dep_airport,arr_airport,dep_utc,block_min,aircraft_type,days) values
 ('LAT201','LFPG','CYUL','23:30',450,'B77W',array[1,2,3,4,5,6,7]::smallint[]),
 ('LAT202','LFPG','LFMN','07:00',90,'A320',array[1,2,3,4,5,6,7]::smallint[]),
 ('LAT203','LFMN','LFPG','10:15',85,'A320',array[1,2,3,4,5,6,7]::smallint[]),
 ('LAT204','LFPG','LFBO','13:00',80,'A320',array[1,2,3,4,5,6,7]::smallint[]),
 ('LAT205','CYUL','LFPG','15:00',420,'B77W',array[1,2,3,4,5,6,7]::smallint[]),
 ('LAT206','LFQQ','LFPG','09:00',55,'A320',array[1,2,3,4,5,6,7]::smallint[]),
 ('LAT207','LFPG','LFBO','17:00',80,'A320',array[1,2,3,4,5,6,7]::smallint[]),
 ('LAT0207','LFPG','LFBO','18:00',80,'A320',array[1,2,3,4,5,6,7]::smallint[]);
select set_config('fixture.day',((now() at time zone 'UTC')::date+1)::text,false);
select set_config('fixture.today',((now() at time zone 'UTC')::date)::text,false);
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',false);
do $$declare p jsonb;begin
 p:=public.lat_auto_program(current_setting('fixture.day')::date);
 if p->>'source'<>'manual_catalogue' or jsonb_array_length(p->'rows')<>8 then raise exception 'manual programme changed before activation';end if;
 begin perform public.lat_auto_preview(current_setting('fixture.day')::date);raise exception 'unauthorized preview';exception when insufficient_privilege then null;end;
 begin perform public.lat_auto_set_rule('LFPG','CYUL','A359',440,120,true);raise exception 'unauthorized rule';exception when insufficient_privilege then null;end;
 begin perform public.lat_auto_set_assign_mode(true);raise exception 'unauthorized auto assignment';exception when insufficient_privilege then null;end;
 begin perform count(*) from public.lat_auto_route_rules;raise exception 'raw rules leaked';exception when insufficient_privilege then null;end;
end$$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
do $$declare p jsonb;begin
 begin perform public.lat_auto_generate(current_setting('fixture.day')::date);raise exception 'generation without opt-in';exception when insufficient_privilege then null;end;
 begin perform public.lat_auto_set_assign_mode(true);raise exception 'assignment mode enabled without programme opt-in';exception when insufficient_privilege then null;end;
 begin perform public.lat_auto_set_rule('LFPG','CYUL','A359',null,120,true);raise exception 'silent B77W to A359';exception when invalid_parameter_value then null;end;
 begin perform public.lat_auto_set_rule('ZZZZ','LFPG','A359',200,120,true);raise exception 'invented route accepted';exception when invalid_parameter_value then null;end;
 p:=public.lat_auto_preview(current_setting('fixture.day')::date);
 if (p->>'selected_count')::int<>0 then raise exception 'unapproved programme allocated';end if;
end$$;
select public.lat_auto_set_limits(2,720,45);
select public.lat_auto_set_rule('LFPG','LFMN','A320',null,45,true);
select public.lat_auto_set_rule('LFMN','LFPG','A320',null,45,true);
select public.lat_auto_set_rule('LFPG','LFBO','A320',null,45,true);
select public.lat_auto_set_rule('LFQQ','LFPG','A320',null,45,true);
select public.lat_auto_set_rule('LFPG','CYUL','A359',440,120,true);
select public.lat_auto_set_rule('CYUL','LFPG','A359',420,120,true);
select set_config('fixture.preview',public.lat_auto_preview(current_setting('fixture.day')::date)::text,false);
do $$declare p jsonb:=current_setting('fixture.preview')::jsonb;begin
 if (p->>'selected_count')::int<>3 or (p->>'source_count')::int<>8 or (p->>'ready_aircraft')::int<>3 then raise exception 'wrong capacity: %',p;end if;
 if not exists(select 1 from jsonb_array_elements(p->'rows') x where x->>'flight'='LAT201' and x->>'type'='A359' and x->>'source_type'='B77W' and x->>'reg'='F-A350' and (x->>'block_min')::int=440
   and ((x->>'arr_at')::timestamptz at time zone 'UTC')::date=current_setting('fixture.day')::date+1) then raise exception 'approved A350 overnight unavailable';end if;
 if not exists(select 1 from jsonb_array_elements(p->'rows') x where x->>'flight'='LAT203' and x->>'reg'='F-A320' and (x->>'rotation_order')::int=2) then raise exception 'planned rotation missing';end if;
 if exists(select 1 from jsonb_array_elements(p->'rows') x where x->>'flight' in ('LAT204','LAT205','LAT206','LAT207','LAT0207') and x->>'status'='candidate') then raise exception 'capacity/alias/stale false assignment';end if;
end$$;
reset role;
do $$begin if exists(select 1 from public.lat_auto_days) or exists(select 1 from public.lat_auto_occurrences) then raise exception 'preview wrote programme';end if;end$$;
update public.aircraft_state set condition=52,updated_at=now() where reg='F-A320';
set role authenticated;
do $$begin
 begin perform public.lat_auto_confirm(current_setting('fixture.day')::date,current_setting('fixture.preview')::jsonb,true);raise exception 'stale preview accepted';
 exception when serialization_failure then null;end;
end$$;
reset role;
update public.aircraft_state set condition=92,updated_at=now() where reg='F-A320';
set role authenticated;
select set_config('fixture.preview',public.lat_auto_preview(current_setting('fixture.day')::date)::text,false);
do $$declare r jsonb;begin
 r:=public.lat_auto_confirm(current_setting('fixture.day')::date,current_setting('fixture.preview')::jsonb,true);
 if r->>'status'<>'official' or (r->>'count')::int<>3 then raise exception 'wrong official count';end if;
 r:=public.lat_auto_generate(current_setting('fixture.day')::date);if not (r->>'already')::boolean then raise exception 'generation not idempotent';end if;
 r:=public.lat_auto_program(current_setting('fixture.today')::date);
 if r->>'source'<>'auto_not_generated' or jsonb_array_length(r->'rows')<>0 then raise exception 'manual fallback in enabled auto';end if;
end$$;
reset role;
do $$begin
 if (select count(*) from public.company_flights)<>8 or (select count(*) from public.lat_auto_occurrences)<>3 then raise exception 'template deletion or duplicate';end if;
 if exists(select 1 from public.aircraft_state where reg in ('F-A320','F-A350') and location<>'LFPG') then raise exception 'programme faked aircraft position';end if;
 if (select count(*) from public.aircraft_bookings)<>1 or exists(select 1 from public.lat_assignments) then raise exception 'programme booked an aircraft or assigned a pilot';end if;
 begin insert into public.lat_auto_occurrences(departure_date,flight_number,departure,arrival,dep_at,arr_at,occupied_from,occupied_until,aircraft_type,source_type,source_at,rule_at,reg,initial_location,initial_state_at,block_min,turn_min,rotation_order)
  select departure_date,'LAT999',departure,arrival,dep_at,arr_at,occupied_from,occupied_until,aircraft_type,source_type,source_at,rule_at,reg,initial_location,initial_state_at,block_min,turn_min,8 from public.lat_auto_occurrences where flight_number='LAT202';
 raise exception 'overlapping official aircraft occupancy accepted';exception when exclusion_violation then null;end;
end$$;
-- Effective programme consumed by .19 assignments, own opt-in still required.
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',false);
select public.lat_assign_available((current_setting('fixture.day')::date+time '06:00') at time zone 'UTC',(current_setting('fixture.day')::date+time '12:00') at time zone 'UTC','LFPG');
do $$declare p jsonb:=public.lat_auto_program(current_setting('fixture.day')::date);begin
 if p->>'source'<>'auto_official' or jsonb_array_length(p->'rows')<>3 or p::text like '%pilot_id%' then raise exception 'official read privacy/count';end if;
end$$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000003',false);
select public.lat_assign_available((current_setting('fixture.day')::date+time '22:00') at time zone 'UTC',((current_setting('fixture.day')::date+1)+time '10:00') at time zone 'UTC','LFPG');
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
select public.lat_assign_qualify('LAT002','A320',true);
select public.lat_assign_qualify('LAT003','A359',true);
do $$declare p jsonb:=public.lat_assign_preview(current_setting('fixture.day')::date);r jsonb;begin
 if jsonb_array_length(p->'rows')<>3 then raise exception 'assignment included catalogue not official';end if;
 if not exists(select 1 from jsonb_array_elements(p->'rows') x where x->>'flight'='LAT201' and x->>'type'='A359' and x->>'reg'='F-A350' and x->>'pilot'='LAT003' and x->>'status'='candidate') then raise exception 'official A350 assignment invalid';end if;
 if exists(select 1 from jsonb_array_elements(p->'rows') x where x->>'flight'='LAT203' and x->>'status'='candidate') then raise exception 'pilot assigned using predicted position';end if;
 begin perform public.lat_auto_assign_day(current_setting('fixture.day')::date);raise exception 'auto assigned without separate opt-in';exception when insufficient_privilege then null;end;
 perform public.lat_auto_set_assign_mode(true);
 r:=public.lat_auto_assign_day(current_setting('fixture.day')::date);
 if (r->>'assigned')::int<>2 then raise exception 'wrong opt-in assignment count';end if;
 r:=public.lat_auto_assign_day(current_setting('fixture.day')::date);
 if (r->>'assigned')::int<>0 then raise exception 'auto assignment not idempotent';end if;
end$$;
-- Next day generation with already committed future rotations is conservative:
-- it cannot pretend those aircraft are elsewhere or allocate them twice.
do $$declare p jsonb;begin
 p:=public.lat_auto_generate(current_setting('fixture.today')::date);
 if p->>'status'<>'official' or (p->>'count')::int<>0 then raise exception 'capacity overcommit across date';end if;
 p:=public.lat_auto_generate(current_setting('fixture.today')::date);
 if not (p->>'already')::boolean then raise exception 'empty date not idempotent';end if;
end$$;
-- Changing the catalogue flags the immutable official occurrence; disabling mode
-- doesn't erase earlier generated days or silently restore the larger catalogue.
update public.company_flights set active=false where number='LAT201';
do $$declare p jsonb:=public.lat_auto_program(current_setting('fixture.day')::date);begin
 if not exists(select 1 from jsonb_array_elements(p->'rows') x where x->>'flight'='LAT201' and (x->>'review')::boolean) then raise exception 'changed source not flagged';end if;
end$$;
select public.lat_auto_disable();
do $$declare p jsonb:=public.lat_auto_program(current_setting('fixture.day')::date);begin
 if p->>'source'<>'auto_official' or jsonb_array_length(p->'rows')<>3 or (p->>'auto_assign_enabled')::boolean then raise exception 'disable erased official date or assignment opt-in remained';end if;
 begin perform public.lat_auto_assign_day(current_setting('fixture.day')::date);raise exception 'auto assignment after disable';exception when insufficient_privilege then null;end;
end$$;
reset role;
do $$begin
 if (select count(*) from public.lat_auto_occurrences)<>3 or (select count(*) from public.lat_auto_days)<>2 then raise exception 'unexpected official mutations';end if;
 if not exists(select 1 from public.lat_assignments where flight_number='LAT201' and public.lat_assign_review(lat_assignments)) then raise exception 'assignment source review missing';end if;
end$$;
select 'PASS isolated .20 programme, capacity, programme source, .19 assignment and privacy' as result;
-- Scale fixture only: 208 approved-network catalogue rows at a simultaneous
-- departure, five actually admissible aircraft; no production data.
-- Roll back so the prior concurrency fixture's two official dates survive.
begin;
delete from public.lat_assignments;
delete from public.lat_auto_occurrences;
delete from public.lat_auto_days;
delete from public.lat_auto_route_rules;
update public.company_flights set active=false;
update public.aircraft_state set active=false;
insert into public.aircraft_state(reg,type,location,condition,updated_at,active)
 values ('T-A319','A319','LFPG',95,now(),true),('T-A320','A320','LFPG',95,now(),true),
 ('T-A321','A321','LFPG',95,now(),false),('T-A359','A359','LFPG',95,now(),true),
 ('T-B738','B738','LFPG',95,now(),true),('T-B38M','B38M','LFPG',95,now(),true),('T-B77W','B77W','LFPG',95,now(),false);
insert into public.company_flights(number,dep_airport,arr_airport,dep_utc,block_min,aircraft_type,active,days)
 select 'LAT'||(3000+g),'LFPG','LFBO','09:00',80,
 (array['A319','A320','A321','A359','B738','B38M','B77W'])[(g%7)+1],true,array[1,2,3,4,5,6,7]::smallint[]
 from generate_series(0,207) g;
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
select public.lat_auto_set_limits(4,720,45);
select public.lat_auto_set_rule('LFPG','LFBO',t,null,45,true) from unnest(array['A319','A320','A321','A359','B738','B38M','B77W']) t;
do $$declare p jsonb:=public.lat_auto_preview((now() at time zone 'UTC')::date+1);begin
 if (p->>'source_count')::int<>208 or (p->>'ready_aircraft')::int<>5 or (p->>'selected_count')::int<>5 then raise exception '208 catalogue / five aircraft capacity failure: %',p;end if;
 if (select count(distinct x->>'reg') from jsonb_array_elements(p->'rows') x where x->>'status'='candidate')<>5 then raise exception 'overlapping aircraft reused';end if;
 if not exists(select 1 from jsonb_array_elements(p->'rows') x where x->>'status'='candidate' and x->>'type'='A359' and x->>'reg'='T-A359') then raise exception 'A350 excluded incorrectly';end if;
end$$;
reset role;
update public.aircraft_state set active=true where reg in ('T-A321','T-B77W');
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
do $$declare p jsonb:=public.lat_auto_preview((now() at time zone 'UTC')::date+1);begin
 if (p->>'selected_count')::int<>7 or (select count(distinct x->>'type') from jsonb_array_elements(p->'rows') x where x->>'status'='candidate')<>7 then raise exception 'all seven models must be supported: %',p;end if;
end$$;
reset role;
update public.aircraft_state set active=false where reg like 'T-%';
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
do $$declare p jsonb:=public.lat_auto_preview((now() at time zone 'UTC')::date+1);begin
 if (p->>'selected_count')::int<>0 then raise exception 'no eligible aircraft generated flight';end if;
 begin perform public.lat_auto_confirm((now() at time zone 'UTC')::date+1,p,true);raise exception 'empty first activation accepted';exception when invalid_parameter_value then null;end;
end$$;
reset role;
rollback;
select 'PASS synthetic 208 catalogue rows / five eligible aircraft, all seven types, empty activation rejected' as result;
