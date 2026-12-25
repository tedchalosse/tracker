\set ON_ERROR_STOP on
\ir service-reconsider-postgres.sql
\ir ../supabase/roster-flex-forecast.sql
\ir ../supabase/roster-flex-forecast.sql
-- Distinct future fixture. No live company records, bookings or Discord calls.
insert into auth.users values ('00000000-0000-0000-0000-000000000083');
insert into public.pilots(id,pseudo,is_admin,banned,created_at) values ('00000000-0000-0000-0000-000000000083','Future flexible fixture',false,false,now());
insert into public.tracker_pilots(pilot_id,state) values ('00000000-0000-0000-0000-000000000083','active');
insert into public.lat_assign_qualifications(pilot_id,aircraft_type,active) values ('00000000-0000-0000-0000-000000000083','A319',true);
insert into public.aircraft_state(reg,type,location,condition,updated_at) values ('F-R24','A319','ZYRA',100,now());
insert into public.company_flights(number,dep_airport,arr_airport,dep_utc,block_min,aircraft_type,days) values
 ('LAT9861','ZYRA','ZYRB','08:00',20,'A319',array[1,2,3,4,5,6,7]::smallint[]),('LAT9862','ZYRB','ZYRA','11:00',20,'A319',array[1,2,3,4,5,6,7]::smallint[]);
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
select public.lat_auto_set_rule('ZYRA','ZYRB','A319',null,45,true);
select public.lat_auto_set_rule('ZYRB','ZYRA','A319',null,45,true);
reset role;
select set_config('fixture.rosterflexday',((now() at time zone 'UTC')::date+7)::text,false);
-- Existing manual slot remains stored even when overridden for a future forecast.
insert into public.lat_assign_availability(pilot_id,departure,starts_at,ends_at,active)
 select '00000000-0000-0000-0000-000000000083','ZYRA',(d+time '17:00') at time zone 'UTC',(d+time '20:00') at time zone 'UTC',true
 from (select current_setting('fixture.rosterflexday')::date d) q;
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000083',false);
do $$declare d date:=current_setting('fixture.rosterflexday')::date;begin
 perform public.lat_flex_calendar(array[d,d+1,d+2,d+3,d+4,d+5,d+6],'ZYRA',true,true);
 begin perform public.lat_roster_preview(d,d+6);raise exception 'Pilot accessed Direction forecast';exception when insufficient_privilege then null;end;
end $$;
reset role;
select set_config('fixture.rosterflex_original',(select jsonb_build_array((select count(*) from public.lat_assign_availability),(select count(*) from public.lat_assignments),(select count(*) from public.lat_auto_occurrences),(select count(*) from public.aircraft_bookings))::text),false);
do $$declare d date:=current_setting('fixture.rosterflexday')::date;r record;begin
 select * into strict r from public.lat_roster_flex_windows(d) where pilot_id='00000000-0000-0000-0000-000000000083';
 if not r.flex or r.starts_at<>(d::timestamp at time zone 'UTC') or r.ends_at<>((d+2)::timestamp at time zone 'UTC') then raise exception 'Wrong flexible forecast window %',r;end if;
 select * into strict r from public.lat_roster_flex_windows(d+6) where pilot_id='00000000-0000-0000-0000-000000000083';
 if r.ends_at<>((d+7)::timestamp at time zone 'UTC') then raise exception 'Extended past checked calendar %',r;end if;
end $$;
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
do $$declare d date:=current_setting('fixture.rosterflexday')::date;p jsonb;n int;begin
 p:=public.lat_roster_preview(d,d+6);
 select count(*) into n from jsonb_array_elements(p->'rows') x where x.value->>'reg'='F-R24';
 if n<>12 or exists(select 1 from jsonb_array_elements(p->'rows') x where x.value->>'reg'='F-R24' and (x.value->>'date'= (d+6)::text or x.value->>'flex_day'<>'true')) then raise exception 'Expected six two-sector services with recovery day; got % %',n,p;end if;
 perform set_config('fixture.rosterflex_quote',p::text,false);
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000083',false);
select public.lat_flex_calendar(array[current_setting('fixture.rosterflexday')::date+1],'ZYRA',false,false);
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
do $$declare d date:=current_setting('fixture.rosterflexday')::date; p jsonb;begin
 begin perform public.lat_roster_publish(d,d+6,current_setting('fixture.rosterflex_quote')::jsonb);raise exception 'Stale forecast accepted';exception when serialization_failure then null;end;
 p:=public.lat_roster_preview(d,d+6);
 if exists(select 1 from jsonb_array_elements(p->'rows') x where x.value->>'reg'='F-R24' and x.value->>'date'=(d+1)::text) then raise exception 'Unchecked day still calculated';end if;
 if public.lat_roster_publish(d,d+6,p)<1 then raise exception 'Cannot publish valid roster';end if;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000083',false);
do $$declare p jsonb;d date:=current_setting('fixture.rosterflexday')::date;begin
 p:=public.lat_roster_read();
 if jsonb_array_length(p->'rows')<2 or exists(select 1 from jsonb_array_elements(p->'rows') x where x.value->>'reg'<>'F-R24' or x.value->>'review'='true') then raise exception 'Own forecast missing or incorrectly marked %',p;end if;
 perform public.lat_flex_calendar(array[d],'ZYRA',false,false);
 p:=public.lat_roster_read();if not exists(select 1 from jsonb_array_elements(p->'rows') x where x.value->>'date'=d::text and x.value->>'review'='true') then raise exception 'Withdrawn day not marked for review %',p;end if;
end $$;
reset role;
do $$declare d date:=current_setting('fixture.rosterflexday')::date;r record;p jsonb;begin
 select * into strict r from public.lat_roster_flex_windows(d) where pilot_id='00000000-0000-0000-0000-000000000083';
 if r.flex or r.starts_at<>(d+time '17:00') at time zone 'UTC' then raise exception 'Manual availability erased or overridden after withdrawal %',r;end if;
 p:=jsonb_build_array((select count(*) from public.lat_assign_availability),(select count(*) from public.lat_assignments),(select count(*) from public.lat_auto_occurrences),(select count(*) from public.aircraft_bookings));
 if p is distinct from current_setting('fixture.rosterflex_original')::jsonb then raise exception 'Forecast changed operational records';end if;
end $$;
set role anon;
do $$begin begin perform public.lat_roster_flex_windows(current_date);raise exception 'Private windows exposed';exception when insufficient_privilege then null;end;end$$;
reset role;
\echo PASS future 24h windows, six-day rest, manual preserved, unpublished preview, stale consent rejected and own forecast visible.