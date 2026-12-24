\set ON_ERROR_STOP on
-- Disposable isolated PostgreSQL, no production data or network.
create role anon nologin;
create role authenticated nologin;
create schema auth;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
grant usage on schema auth to authenticated,anon;
grant execute on function auth.uid() to authenticated,anon;
create publication supabase_realtime;
\ir ../supabase/chat.sql
insert into auth.users select ('00000000-0000-0000-0000-'||lpad(g::text,12,'0'))::uuid from generate_series(1,3) g;
insert into public.pilots(id,pseudo,is_admin,banned,created_at) select id,'Fixture '||right(id::text,1),right(id::text,1)='1',false,now() from auth.users;
\ir ../supabase/tracker-pilots.sql
update public.tracker_pilots set state='active';
\ir ../supabase/avions.sql
\ir ../supabase/hangar.sql
\ir ../supabase/vols.sql
\ir ../supabase/assignment-preview.sql
\ir ../supabase/auto-programme-preview.sql
\ir ../supabase/crew-roster-preview.sql
\ir ../supabase/crew-roster-preview.sql
\ir ../supabase/crew-roster-return-preview.sql
\ir ../supabase/late-dispatch-preview.sql
\ir ../supabase/crew-roster-return-preview.sql
\ir ../supabase/late-dispatch-preview.sql
delete from public.aircraft_state;
insert into public.aircraft_state(reg,type,location,condition,updated_at) values ('F-ROST','A320','LFPG',95,now()),('F-NA','A320','LFPG',52,now());
insert into public.company_flights(number,dep_airport,arr_airport,dep_utc,block_min,aircraft_type,days) values
 ('LAT900','LFPG','LFBO','07:00',90,'A320',array[1,2,3,4,5,6,7]::smallint[]),('LAT901','LFPG','LFMN','08:00',90,'A320',array[1,2,3,4,5,6,7]::smallint[]),('LAT902','LFMN','LFPG','11:30',90,'A320',array[1,2,3,4,5,6,7]::smallint[]),('LAT903','LFPG','LFBO','23:30',90,'A320',array[1,2,3,4,5,6,7]::smallint[]);
select set_config('fixture.day',((now() at time zone 'UTC')::date+1)::text,false);
update public.lat_auto_settings set enabled=true,auto_assign_enabled=true;
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
select public.lat_auto_set_rule('LFPG','LFMN','A320',null,45,true);select public.lat_auto_set_rule('LFMN','LFPG','A320',null,45,true);select public.lat_auto_set_rule('LFPG','LFBO','A320',null,45,true);
select public.lat_assign_qualify('LAT002','A320',true);
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',false);
select set_config('fixture.slots',(select jsonb_agg(jsonb_build_object('start',d::text||'T06:00:00Z','end',d::text||'T18:00:00Z','departure','LFPG')) from (select current_setting('fixture.day')::date d union all select current_setting('fixture.day')::date+2)d)::text,false);
do $$begin
 if public.lat_roster_calendar(current_setting('fixture.slots')::jsonb)<>2 then raise exception 'bulk calendar failed';end if;
 if public.lat_roster_calendar(current_setting('fixture.slots')::jsonb)<>0 then raise exception 'duplicate calendar not idempotent';end if;
 begin perform public.lat_roster_preview(current_setting('fixture.day')::date,current_setting('fixture.day')::date+2);raise exception 'unauthorized preview'; exception when insufficient_privilege then null;end;
 begin perform public.lat_roster_read_direction();raise exception 'unauthorized read all';exception when insufficient_privilege then null;end;
 begin perform count(*) from public.lat_crew_rosters;raise exception 'direct read';exception when insufficient_privilege then null;end;
 begin perform public.lat_roster_calendar(jsonb_build_array(jsonb_build_object('start',(current_setting('fixture.day')::date+1)::text||'T06:00:00Z','end',(current_setting('fixture.day')::date+1)::text||'T18:00:00Z','departure','LFPG'),jsonb_build_object('start',current_setting('fixture.day')||'T07:00:00Z','end',current_setting('fixture.day')||'T18:00:00Z','departure','LFPG')));raise exception 'overlap accepted';exception when exclusion_violation then null;end;
end$$;
reset role;
do $$begin if (select count(*) from public.lat_assign_availability)<>2 then raise exception 'partial calendar persisted';end if;end$$;
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
select set_config('fixture.plan',public.lat_roster_preview(current_setting('fixture.day')::date,current_setting('fixture.day')::date+2)::text,false);
do $$declare p jsonb:=current_setting('fixture.plan')::jsonb;begin
 if jsonb_array_length(p->'rows')<>4 then raise exception 'Expected two round trips on non-consecutive days: %',p;end if;
 if exists(select 1 from jsonb_array_elements(p->'rows') x where x->>'pilot'<>'LAT002' or x->>'reg'<>'F-ROST' or x->>'flight' not in('LAT901','LAT902') or x->>'date'=(current_setting('fixture.day')::date+1)::text) then raise exception 'wrong projected legs or rest day';end if;
 if (select count(*) from jsonb_array_elements(p->'rows') x where x->>'flight'='LAT902' and (x->>'leg')::int=2)<>2 then raise exception 'return not chained';end if;
 if public.lat_roster_publish(current_setting('fixture.day')::date,current_setting('fixture.day')::date+2,p)<>4 then raise exception 'publication failed';end if;
 if jsonb_array_length(public.lat_roster_read_direction()->'rows')<>4 then raise exception 'Direction cannot read published services';end if;
 if jsonb_array_length(public.lat_roster_read()->'rows')<>0 then raise exception 'Direction personal view leaks other pilots';end if;
 begin perform public.lat_roster_publish(current_setting('fixture.day')::date+10,current_setting('fixture.day')::date+10,public.lat_roster_preview(current_setting('fixture.day')::date+10,current_setting('fixture.day')::date+10));raise exception 'empty roster published';exception when invalid_parameter_value then null;end;
end$$;
reset role;
do $$begin if exists(select 1 from public.lat_auto_occurrences) or exists(select 1 from public.lat_assignments) or exists(select 1 from public.aircraft_bookings) or (select location from public.aircraft_state where reg='F-ROST')<>'LFPG' then raise exception 'forecast changed production-like state';end if;end$$;
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',false);
do $$begin if jsonb_array_length(public.lat_roster_read()->'rows')<>4 then raise exception 'own forecast absent';end if;end$$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000003',false);
do $$begin if jsonb_array_length(public.lat_roster_read()->'rows')<>0 then raise exception 'foreign forecast leak';end if;end$$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
do $$declare p jsonb:=public.lat_auto_preview(current_setting('fixture.day')::date);begin if (p->>'selected_count')::int<>2 then raise exception 'Official preview did not respect published roster: %',p;end if;end$$;
reset role;
select 'PASS crew calendar, atomic conflicts, two rotations, rest day, pilot scoping, actual readiness and zero booking mutation' as result;

-- Overnight single long-haul leg with a declared window ending the next day.
insert into public.aircraft_state(reg,type,location,condition,updated_at) values ('F-LONG','B77W','LFPG',95,now());
insert into public.company_flights(number,dep_airport,arr_airport,dep_utc,block_min,aircraft_type,days) values('LAT990','LFPG','KJFK','23:30',540,'B77W',array[1,2,3,4,5,6,7]::smallint[]);
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
select public.lat_assign_qualify('LAT003','B77W',true);
select public.lat_auto_set_rule('LFPG','KJFK','B77W',null,120,true);
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000003',false);
select public.lat_roster_calendar(jsonb_build_array(jsonb_build_object('start',current_setting('fixture.day')||'T22:00:00Z','end',(current_setting('fixture.day')::date+1)::text||'T12:00:00Z','departure','LFPG')));
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
do $$declare p jsonb:=public.lat_roster_preview(current_setting('fixture.day')::date,current_setting('fixture.day')::date+2);begin
 if not exists(select 1 from jsonb_array_elements(p->'rows') x where x->>'flight'='LAT990' and x->>'pilot'='LAT003' and x->>'reg'='F-LONG' and ((x->>'arr_at')::timestamptz at time zone 'UTC')::date=current_setting('fixture.day')::date+1) then raise exception 'Long-haul overnight missing: %',p;end if;
end$$;
reset role;
select 'PASS qualified long-haul overnight sector and next-day arrival' as result;

\ir ../supabase/late-service-continuation-preview.sql
\ir ../supabase/late-service-continuation-preview.sql
-- Supplemental departure fixture, never connected to production.

insert into public.aircraft_state(reg,type,location,condition,updated_at) values
 ('F-LATE','A320','EHAM',95,now()),('F-STALE','A320','EHAM',95,now()-interval '25 hours');
insert into public.company_flights(number,dep_airport,arr_airport,dep_utc,block_min,aircraft_type,days) values
 ('LAT991','EHAM','EDDB','00:01',60,'A320',array[1,2,3,4,5,6,7]::smallint[]);
insert into public.lat_auto_days(departure_date,selected_count,source_count,ready_aircraft,settings_snapshot) values((now() at time zone 'UTC')::date,0,1,1,'{}');
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
select public.lat_auto_set_rule('EHAM','EDDB','A320',null,45,true);
select public.lat_assign_qualify('LAT001','A320',true);
select set_config('fixture.after',date_trunc('minute',now()+interval '70 minutes')::text,false);
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',false);
do $$declare a timestamptz:=current_setting('fixture.after')::timestamptz;p jsonb; e jsonb;begin
 if (a at time zone 'UTC')::date<>(now() at time zone 'UTC')::date then
  begin perform public.lat_late_preview('EHAM',a);raise exception 'next day accepted';exception when invalid_parameter_value then null;end;
  raise notice 'Near UTC midnight; supplemental same-day case skipped';return;
 end if;
 if public.lat_late_preview('EHAM',a)->>'reason'<>'NO_VOLUNTARY_WINDOW' then raise exception 'No-slot guard failed';end if;
 if public.lat_roster_calendar(jsonb_build_array(jsonb_build_object('start',to_char(date_trunc('minute',now()+interval '3 minutes') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),'end',to_char(date_trunc('minute',now()+interval '5 hours') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),'departure','EHAM')))<>1 then raise exception 'today slot failed';end if;
 p:=public.lat_late_preview('EHAM',a);
 if jsonb_array_length(p->'rows')<>1 or p->'rows'->0->>'reg'<>'F-LATE' or p->'rows'->0->>'flight'<>'LAT991' then raise exception 'late candidate invalid: %',p;end if;
 if jsonb_array_length(p->'parked')<>0 then raise exception 'foreign direction data';end if;
 e:=p->'rows'->0;
 begin perform public.lat_late_confirm('EHAM',a,e||jsonb_build_object('flight','LAT999'));raise exception 'tampered preview accepted';exception when serialization_failure then null;end;
 begin perform public.lat_late_confirm_parked('F-STALE','EHAM', now()-interval '25 hours');raise exception 'pilot attestation allowed';exception when insufficient_privilege then null;end;
 if public.lat_late_confirm('EHAM',a,e)->>'status'<>'official' then raise exception 'supplement not confirmed';end if;
 begin perform public.lat_late_confirm('EHAM',a,e);raise exception 'duplicate confirmation';exception when serialization_failure then null;end;
end $$;
reset role;
do $$begin
 if (current_setting('fixture.after')::timestamptz at time zone 'UTC')::date=(now() at time zone 'UTC')::date then
  if (select count(*) from public.lat_auto_occurrences where flight_number='LAT991')<>1 then raise exception 'missing supplemental occurrence';end if;
  if (select count(*) from public.lat_assignments where flight_number='LAT991' and not public.lat_assign_review(lat_assignments))<>1 then raise exception 'missing/reviewed supplemental assignment';end if;
  if (select count(*) from public.lat_late_dispatches where flight_number='LAT991')<>1 then raise exception 'missing audit';end if;
  if (select count(*) from public.aircraft_bookings)<>0 then raise exception 'reservation mutation';end if;
 end if;
end $$;
select set_config('fixture.stale',(select updated_at::text from public.aircraft_state where reg='F-STALE'),false);
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
do $$begin
 begin perform public.lat_late_confirm_parked('F-STALE','LFPG',current_setting('fixture.stale')::timestamptz);raise exception 'location teleport accepted';exception when serialization_failure then null;end;
 if not public.lat_late_confirm_parked('F-STALE','EHAM',current_setting('fixture.stale')::timestamptz) then raise exception 'same parking confirmation failed';end if;
end $$;
reset role;
do $$begin if (select location from public.aircraft_state where reg='F-STALE')<>'EHAM' or (select count(*) from public.lat_parked_confirmations where reg='F-STALE')<>1 then raise exception 'parking attestation audit';end if;end $$;
select 'PASS return-first, Direction published roster, supplementary explicit day-of assignment, no booking, same-location attestation' as result;

-- Test.26: one voluntary service from LFBO. Actual first landing at LFRS
-- five minutes before its scheduled arrival; a state timestamp alone is
-- deliberately insufficient. Exact pilot/flight/airport journal proof required.
select ((now() at time zone 'UTC')::time between time '04:00' and time '22:30') as run_continuation \gset
\if :run_continuation
insert into public.aircraft_state(reg,type,location,condition,updated_at) values
 ('F-SVC','A320','LFRS',95,date_trunc('minute',now()-interval '70 minutes')),
 ('F-OTHER','A320','LFRS',95,now());
insert into public.company_flights(number,dep_airport,arr_airport,dep_utc,block_min,aircraft_type,days) values
 ('LAT980','LFBO','LFRS','00:01',60,'A320',array[1,2,3,4,5,6,7]::smallint[]),
 ('LAT981','LFRS','LFBO','00:01',60,'A320',array[1,2,3,4,5,6,7]::smallint[]),
 ('LAT982','LFRS','LFBD',to_char((now()+interval '60 minutes') AT TIME ZONE 'UTC','HH24:MI'),60,'A320',array[1,2,3,4,5,6,7]::smallint[]);
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
select public.lat_auto_set_rule('LFBO','LFRS','A320',null,45,true);
select public.lat_auto_set_rule('LFRS','LFBO','A320',null,45,true);
select public.lat_auto_set_rule('LFRS','LFBD','A320',null,45,true);
reset role;
insert into public.lat_assign_availability(pilot_id,departure,starts_at,ends_at,active)
 values('00000000-0000-0000-0000-000000000001','LFBO',now()-interval '4 hours',now()+interval '5 hours',true);
select set_config('fixture.svc.slot',(select id::text from public.lat_assign_availability where pilot_id='00000000-0000-0000-0000-000000000001' and departure='LFBO'),false);
select set_config('fixture.svc.dep',date_trunc('minute',now()-interval '125 minutes')::text,false);
insert into public.lat_auto_occurrences(departure_date,flight_number,departure,arrival,dep_at,arr_at,occupied_from,occupied_until,aircraft_type,source_type,source_at,rule_at,reg,initial_location,initial_state_at,block_min,turn_min,rotation_order)
 select (now() at time zone 'UTC')::date,f.number,f.dep_airport,f.arr_airport,t.dep,t.dep+interval '60 minutes',t.dep-interval '45 minutes',t.dep+interval '105 minutes',f.aircraft_type,f.aircraft_type,f.updated_at,r.updated_at,'F-SVC','LFBO',t.dep-interval '1 hour',60,45,1
 from public.company_flights f join public.lat_auto_route_rules r on r.departure=f.dep_airport and r.arrival=f.arr_airport and r.aircraft_type=f.aircraft_type cross join lateral (select current_setting('fixture.svc.dep')::timestamptz as dep)t where f.number='LAT980';
insert into public.lat_assignments(flight_number,departure_date,departure,arrival,aircraft_type,dep_at,arr_at,occupied_from,occupied_until,reg,pilot_id,availability_id,state_at,programme_at,qualification_at,state,assigned_by)
 select o.flight_number,o.departure_date,o.departure,o.arrival,o.aircraft_type,o.dep_at,o.arr_at,o.occupied_from,o.occupied_until,o.reg,q.pilot_id,current_setting('fixture.svc.slot')::bigint,o.initial_state_at,d.generated_at,q.validated_at,'planned',q.pilot_id
 from public.lat_auto_occurrences o join public.lat_auto_days d using(departure_date) join public.lat_assign_qualifications q on q.pilot_id='00000000-0000-0000-0000-000000000001' and q.aircraft_type=o.aircraft_type where o.flight_number='LAT980';
update public.lat_auto_days set selected_count=selected_count+1,source_count=greatest(source_count,selected_count+1) where departure_date=(now() at time zone 'UTC')::date;
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
do $$begin
 if public.lat_late_preview('LFBO',date_trunc('minute',now()+interval '60 minutes'))->>'reason'<>'ARRIVEE_NON_CONFIRMEE' then raise exception 'Position timestamp accepted as actual flight';end if;
end $$;
reset role;
insert into public.aircraft_log(reg,kind,at,user_id,callsign,dep,arr,minutes) values ('F-SVC','vol',date_trunc('minute',now()-interval '70 minutes'),'00000000-0000-0000-0000-000000000002','LAT980','LFBO','LFRS',55);
set role authenticated;
do $$begin if public.lat_late_preview('LFBO',date_trunc('minute',now()+interval '60 minutes'))->>'reason'<>'ARRIVEE_NON_CONFIRMEE' then raise exception 'Foreign pilot log accepted';end if;end $$;
reset role;
insert into public.aircraft_log(reg,kind,at,user_id,callsign,dep,arr,minutes) values ('F-SVC','vol',date_trunc('minute',now()-interval '70 minutes'),'00000000-0000-0000-0000-000000000001','LAT980','LFBO','LFRS',55);
insert into public.aircraft_bookings(reg,user_id,pseudo,taken_at,until,kind) values ('F-SVC','00000000-0000-0000-0000-000000000001','Fixture 1',now()-interval '70 minutes',now()+interval '10 minutes','maintenance');
set role authenticated;
do $$begin if public.lat_late_preview('LFBO',date_trunc('minute',now()+interval '60 minutes'))->>'reason'<>'SERVICE_ESCALE' then raise exception 'Maintenance guard failed';end if;end $$;
reset role;
update public.aircraft_bookings set until=now()-interval '1 minute' where reg='F-SVC';
set role authenticated;
do $$declare a timestamptz:=date_trunc('minute',now()+interval '60 minutes');p jsonb;e jsonb;begin
 p:=public.lat_late_preview('LFBO',a);
 if p->>'continuation'<>'true' or p->>'departure'<>'LFRS' or p->>'service_reg'<>'F-SVC' or jsonb_array_length(p->'rows')<>2 then raise exception 'Same service origin/aircraft failed: %',p;end if;
 e:=p->'rows'->0;
 if e->>'flight'<>'LAT981' or e->>'return_to_base'<>'true' or (e->>'availability_id')::bigint<>current_setting('fixture.svc.slot')::bigint then raise exception 'Return priority or existing slot failed: %',e;end if;
 if exists(select 1 from jsonb_array_elements(p->'rows') x where x->>'reg'<>'F-SVC' or x->>'departure'<>'LFRS') then raise exception 'Different aircraft/origin offered';end if;
 begin perform public.lat_late_confirm('LFBO',a,e||jsonb_build_object('reg','F-OTHER'));raise exception 'Tamper accepted';exception when serialization_failure then null;end;
 if public.lat_late_confirm('LFBO',a,e)->>'status'<>'official' then raise exception 'Confirm continuation failed';end if;
end $$;
reset role;
do $$begin
 if (select count(*) from public.lat_assign_availability where pilot_id='00000000-0000-0000-0000-000000000001' and departure='LFBO')<>1 then raise exception 'Availability changed';end if;
 if (select count(*) from public.lat_assignments a where a.flight_number in('LAT980','LAT981') and a.availability_id=current_setting('fixture.svc.slot')::bigint)<>2 then raise exception 'Continuation did not share availability';end if;
 if (select count(*) from public.lat_assignments a where a.flight_number='LAT981' and not public.lat_assign_review(a))<>1 then raise exception 'Verified continuation flagged for review';end if;
 if (select count(*) from public.aircraft_bookings where until>now())<>0 then raise exception 'Implicit booking';end if;
end $$;
select 'PASS proven early arrival, same service, same aircraft, maintenance wait, priority return, exact confirmation, no re-declaration or booking' as result;
\else
select 'Skipped continuation fixture near UTC midnight; date boundary validated separately' as result;
\endif
