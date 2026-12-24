\set ON_ERROR_STOP on
-- PostgreSQL isolated: fresh disposable DB only. Never run against LAT or Supabase.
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
insert into auth.users select ('00000000-0000-0000-0000-'||lpad(g::text,12,'0'))::uuid from generate_series(1,6) g;
insert into public.pilots(id,pseudo,is_admin,banned,created_at)
 select id,'Fixture '||right(id::text,1),right(id::text,1)='1',right(id::text,1)='5',now() from auth.users;
\ir ../supabase/tracker-pilots.sql
update public.tracker_pilots set state='active' where number<>4;
\ir ../supabase/avions.sql
\ir ../supabase/hangar.sql
\ir ../supabase/vols.sql
\ir ../supabase/assignment-preview.sql
\ir ../supabase/assignment-preview.sql
-- The migration is idempotent and existing aircraft/flight controls still exist.
delete from public.aircraft_state;
insert into public.aircraft_state(reg,type,location,condition,updated_at) values
 ('F-READY','A320','LFPG',90,now()),
 ('F-STALE','A320','LFPG',95,now()-interval '2 days'),
 ('F-GRND','A320','LFPG',55,now()),
 ('F-BUSY','A320','LFPG',90,now()),
 ('F-350','A359','LFPG',97,now()),
 ('F-B738','B738','LFPG',95,now()),
 ('F-OTHER','A320','LFBD',93,now());
insert into public.aircraft_bookings(reg,user_id,pseudo,taken_at,until,kind)
 values('F-BUSY','00000000-0000-0000-0000-000000000003','Fixture',now(),now()+interval '2 hours','maintenance');

insert into public.company_flights(number,dep_airport,arr_airport,dep_utc,block_min,aircraft_type,active,days)
 values('LAT101','LFPG','LFMN','06:00',60,'A320',true,array[1,2,3,4,5,6,7]::smallint[]),
 ('LAT102','LFPG','LFBO','08:15',60,'A320',true,array[1,2,3,4,5,6,7]::smallint[]),
 ('LAT103','LFPG','EDDB','23:30',150,'A359',true,array[1,2,3,4,5,6,7]::smallint[]),
 ('LAT104','LFMN','LFPG','11:00',80,'A320',true,array[1,2,3,4,5,6,7]::smallint[]),
 ('LAT105','LFPG','LFBO','09:00',90,'A320',false,array[1,2,3,4,5,6,7]::smallint[]),
 ('LAT106','LFPG','LFBO','09:00',90,'A320',true,array[extract(isodow from (now() at time zone 'UTC')::date)::smallint]),
 ('LAT107','LFPG','LFBO','07:30',80,'B738',true,array[1,2,3,4,5,6,7]::smallint[]),
 ('LAT108','LFBD','LFPG','15:00',60,'A320',true,array[1,2,3,4,5,6,7]::smallint[]),
 ('LAT0108','LFBD','LFPG','16:00',60,'A320',true,array[1,2,3,4,5,6,7]::smallint[]);
select set_config('fixture.day',((now() at time zone 'UTC')::date+1)::text,false);

set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',false);
select public.lat_assign_available((current_setting('fixture.day')::date+time '05:00') at time zone 'UTC',(current_setting('fixture.day')::date+time '11:00') at time zone 'UTC','LFPG');
do $$begin
 begin perform public.lat_assign_available((current_setting('fixture.day')::date+time '05:30') at time zone 'UTC',(current_setting('fixture.day')::date+time '07:30') at time zone 'UTC','LFMN');raise exception 'overlap accepted';
 exception when exclusion_violation then null;end;
 begin perform public.lat_assign_qualify('LAT002','A320',true);raise exception 'self qualification accepted';
 exception when insufficient_privilege then null;end;
 begin perform public.lat_assign_preview(current_setting('fixture.day')::date);raise exception 'pilot preview accepted';
 exception when insufficient_privilege then null;end;
 begin perform count(*) from public.lat_assign_availability;raise exception 'direct read accepted';
 exception when insufficient_privilege then null;end;
 if (public.lat_assign_portal()->>'admin')::boolean then raise exception 'admin leak';end if;
end$$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000003',false);
select public.lat_assign_available((current_setting('fixture.day')::date+time '22:00') at time zone 'UTC',((current_setting('fixture.day')::date+1)+time '06:00') at time zone 'UTC','LFPG');
do $$begin if public.lat_assign_withdraw(1) then raise exception 'foreign availability modified';end if;
 if jsonb_array_length(public.lat_assign_portal()->'availability')<>1 then raise exception 'privacy failure';end if;
 if public.lat_assign_portal()?'pilots' then raise exception 'pilot list leaked';end if;
end$$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000004',false);
do $$begin
 begin perform public.lat_assign_portal();raise exception 'pending access accepted';exception when insufficient_privilege then null;end;
end$$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000005',false);
do $$begin
 begin perform public.lat_assign_portal();raise exception 'banned access accepted';exception when insufficient_privilege then null;end;
end$$;

select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
select public.lat_assign_qualify('LAT002','A320',true);
select public.lat_assign_qualify('LAT003','A359',true);
select public.lat_assign_qualify('LAT006','B738',true); -- qualified but no voluntary window
select set_config('fixture.preview',public.lat_assign_preview(current_setting('fixture.day')::date)::text,false);
do $$declare p jsonb:=current_setting('fixture.preview')::jsonb; n int;begin
 select count(*) into n from jsonb_array_elements(p->'rows') x where x->>'status'='candidate';
 if n<>2 then raise exception 'expected 2 candidates, obtained %: %',n,p;end if;
 if not exists(select 1 from jsonb_array_elements(p->'rows') x where x->>'flight'='LAT101' and x->>'reg'='F-READY' and x->>'pilot'='LAT002') then raise exception 'wrong first match';end if;
 if not exists(select 1 from jsonb_array_elements(p->'rows') x where x->>'flight'='LAT103' and x->>'reg'='F-350' and x->>'pilot'='LAT003'
  and ((x->>'arr_at')::timestamptz at time zone 'UTC')::date=current_setting('fixture.day')::date+1) then raise exception 'overnight invalid';end if;
 if exists(select 1 from jsonb_array_elements(p->'rows') x where x->>'flight' in ('LAT105','LAT106')) then raise exception 'inactive/wrong weekday included';end if;
 if not exists(select 1 from jsonb_array_elements(p->'rows') x where x->>'flight'='LAT104' and x->>'status'='unassigned') then raise exception 'predicted origin used';end if;
 if not exists(select 1 from jsonb_array_elements(p->'rows') x where x->>'flight'='LAT107' and x->>'reason'='PILOTE_NON_CONFIRME') then raise exception 'no opt-in accepted';end if;
 if (select count(*) from jsonb_array_elements(p->'rows') x where x->>'flight' in ('LAT108','LAT0108') and x->>'reason'='PROGRAMME_AMBIGU')<>2 then raise exception 'ambiguous call sign not excluded';end if;
end$$;
reset role;
do $$begin if exists(select 1 from public.lat_assignments) then raise exception 'preview wrote assignment';end if;end$$;
update public.aircraft_state set condition=52,updated_at=now() where reg='F-READY';
set role authenticated;
do $$begin
 begin perform public.lat_assign_commit(current_setting('fixture.day')::date,current_setting('fixture.preview')::jsonb);raise exception 'stale preview accepted';
 exception when serialization_failure then null;end;
end$$;
reset role;
update public.aircraft_state set condition=90,updated_at=now() where reg='F-READY';
set role authenticated;
select set_config('fixture.preview',public.lat_assign_preview(current_setting('fixture.day')::date)::text,false);
do $$declare r jsonb;begin
 r:=public.lat_assign_commit(current_setting('fixture.day')::date,current_setting('fixture.preview')::jsonb);
 if (r->>'assigned')::int<>2 then raise exception 'commit count wrong';end if;
 begin perform public.lat_assign_commit(current_setting('fixture.day')::date,current_setting('fixture.preview')::jsonb);raise exception 'duplicate confirmation accepted';
 exception when serialization_failure then null;end;
end$$;
reset role;
do $$declare a public.lat_assignments;begin
 if (select count(*) from public.lat_assignments where state='planned')<>2 then raise exception 'incorrect persisted count';end if;
 if (select count(*) from public.aircraft_bookings)<>1 then raise exception 'assignment altered bookings';end if;
 if exists(select 1 from public.aircraft_state where reg='F-READY' and location<>'LFPG') then raise exception 'fake position';end if;
 select * into a from public.lat_assignments where flight_number='LAT101';
 -- Direct database constraints are a second defense beyond the RPC.
 begin insert into public.lat_assignments(flight_number,departure_date,departure,arrival,aircraft_type,dep_at,arr_at,occupied_from,occupied_until,
 reg,pilot_id,availability_id,state_at,programme_at,qualification_at,assigned_by)
 values('LAT999',a.departure_date,a.departure,a.arrival,a.aircraft_type,a.dep_at,a.arr_at,a.occupied_from,a.occupied_until,
 a.reg,'00000000-0000-0000-0000-000000000006',a.availability_id,a.state_at,a.programme_at,a.qualification_at,a.assigned_by);
 raise exception 'aircraft overlap accepted';exception when exclusion_violation then null;end;
 begin insert into public.lat_assignments(flight_number,departure_date,departure,arrival,aircraft_type,dep_at,arr_at,occupied_from,occupied_until,
 reg,pilot_id,availability_id,state_at,programme_at,qualification_at,assigned_by)
 values('LAT998',a.departure_date,a.departure,a.arrival,a.aircraft_type,a.dep_at,a.arr_at,a.occupied_from,a.occupied_until,
 'F-OTHER',a.pilot_id,a.availability_id,a.state_at,a.programme_at,a.qualification_at,a.assigned_by);
 raise exception 'pilot overlap accepted';exception when exclusion_violation then null;end;
 -- A lexical alias of the same flight/key cannot be assigned twice even at different times.
 begin insert into public.lat_assignments(flight_number,departure_date,departure,arrival,aircraft_type,dep_at,arr_at,occupied_from,occupied_until,
 reg,pilot_id,availability_id,state_at,programme_at,qualification_at,assigned_by)
 values('LAT0101',a.departure_date,a.departure,a.arrival,a.aircraft_type,a.dep_at+interval '8 hours',a.arr_at+interval '8 hours',a.occupied_from+interval '8 hours',a.occupied_until+interval '8 hours',
 'F-OTHER','00000000-0000-0000-0000-000000000006',a.availability_id,a.state_at,a.programme_at,a.qualification_at,a.assigned_by);
 raise exception 'ambiguous lexical alias accepted';exception when unique_violation then null;end;
 -- Historical booking RPC uses the same table, regardless of client version.
 begin insert into public.aircraft_bookings(reg,user_id,pseudo,taken_at,until,kind)
 values(a.reg,'00000000-0000-0000-0000-000000000006','Other',a.occupied_from,a.occupied_until,'vol');
 raise exception 'incompatible booking accepted';exception when exclusion_violation then null;end;
 insert into public.aircraft_bookings(reg,user_id,pseudo,taken_at,until,kind)
 values(a.reg,a.pilot_id,'Fixture',a.occupied_from,a.occupied_until,'vol');
 update public.aircraft_bookings set kind='maintenance' where reg=a.reg; -- maintenance must never be blocked
 delete from public.aircraft_bookings where reg=a.reg;
end$$;
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',false);
do $$declare p jsonb:=public.lat_assign_portal();begin
 if jsonb_array_length(p->'assignments')<>1 or p::text like '%LAT103%' or p::text like '%F-350%' then raise exception 'pilot privacy failure: %',p;end if;
 if not public.lat_assign_withdraw(1) then raise exception 'withdraw failed';end if;
 if not (public.lat_assign_portal()->'assignments'->0->>'review')::boolean then raise exception 'withdraw not detected';end if;
end$$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
update public.company_flights set active=false where number='LAT101';
do $$declare p jsonb:=public.lat_assign_portal();begin
 if not exists(select 1 from jsonb_array_elements(p->'planned') x where x->>'flight'='LAT101' and (x->>'review')::boolean) then raise exception 'changed programme not flagged';end if;
 if not public.lat_assign_release('LAT101',current_setting('fixture.day')::date) then raise exception 'release failed';end if;
end$$;
reset role;
do $$begin if (select active from public.company_flights where number='LAT101') then raise exception 'release modified calendar';end if;end$$;
-- Legacy take on an unassigned aircraft works unchanged.
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000006',false);
select public.take_aircraft('F-OTHER',now()+interval '1 hour');
select public.release_aircraft('F-OTHER',0);
reset role;
-- Real historical RPC compatibility, with a genuine new programme occurrence
-- starting within the legacy maximum 24h booking range, independent of UTC midnight.
select set_config('fixture.dep2',date_trunc('minute',now()+interval '2 hours')::text,false);
select set_config('fixture.day2',((current_setting('fixture.dep2')::timestamptz at time zone 'UTC')::date)::text,false);
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000006',false);
select public.lat_assign_available(now()+interval '5 minutes',now()+interval '6 hours','LFBD');
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
select public.lat_assign_qualify('LAT006','A320',true);
insert into public.company_flights(number,dep_airport,arr_airport,dep_utc,block_min,aircraft_type,days)
 values('LAT109','LFBD','LFPG',to_char(current_setting('fixture.dep2')::timestamptz at time zone 'UTC','HH24:MI'),60,'A320',
 array[extract(isodow from current_setting('fixture.day2')::date)::smallint]);
do $$declare p jsonb:=public.lat_assign_preview(current_setting('fixture.day2')::date);r jsonb;begin
 if not exists(select 1 from jsonb_array_elements(p->'rows') x where x->>'flight'='LAT109' and x->>'status'='candidate' and x->>'pilot'='LAT006' and x->>'reg'='F-OTHER') then raise exception 'near-term candidate missing';end if;
 r:=public.lat_assign_commit(current_setting('fixture.day2')::date,p);
 if (r->>'assigned')::int<>1 then raise exception 'near-term commit count';end if;
end$$;
-- Old actual RPC: incompatible pilot cannot take that aircraft across its planned occupancy.
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',false);
do $$begin
 begin perform public.take_aircraft('F-OTHER',now()+interval '4 hours');raise exception 'legacy incompatible take accepted';
 exception when exclusion_violation then null;end;
end$$;
-- Assigned pilot can still use the old take/release, then take and complete a flight.
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000006',false);
select public.take_aircraft('F-OTHER',now()+interval '4 hours');
select public.release_aircraft('F-OTHER',0);
select public.take_aircraft('F-OTHER',now()+interval '4 hours');
do $$declare r jsonb;begin
 r:=public.finish_flight('F-OTHER','LAT109','LFBD','LFPG',60,-150,false);
 if r->>'kept'<>'false' or not (r?'maintenance') then raise exception 'legacy finish did not enter maintenance';end if;
end$$;
reset role;
do $$begin
 if not exists(select 1 from public.aircraft_bookings where reg='F-OTHER' and kind='maintenance') then raise exception 'legacy maintenance blocked';end if;
 if not exists(select 1 from public.aircraft_state where reg='F-OTHER' and location='LFPG' and last_flight->>'callsign'='LAT109') then raise exception 'legacy finish state missing';end if;
end$$;
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
select public.lat_assign_release('LAT109',current_setting('fixture.day2')::date);
-- Releasing the assignment did not alter the programme or maintenance.
reset role;
do $$begin
 if not exists(select 1 from public.company_flights where number='LAT109' and active) then raise exception 'assignment release cancelled programme';end if;
 if not exists(select 1 from public.aircraft_bookings where reg='F-OTHER' and kind='maintenance') then raise exception 'assignment release cancelled maintenance';end if;
end$$;
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
select public.hangar_admin('end_maint','F-OTHER');
reset role;
do $$begin if exists(select 1 from public.aircraft_bookings where reg='F-OTHER') then raise exception 'legacy end maintenance failed';end if;end$$;
select 'PASS isolated assignment fixtures including legacy booking, release, finish and maintenance' as result;