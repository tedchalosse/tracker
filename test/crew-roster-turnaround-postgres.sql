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
\ir ../supabase/late-service-continuation-preview.sql
\ir ../supabase/crew-roster-variety-preview.sql
update public.lat_auto_settings set enabled=true,auto_assign_enabled=true;
\ir ../supabase/crew-roster-turnaround-activation.sql
\ir ../supabase/crew-roster-turnaround-activation.sql
delete from public.aircraft_state;
insert into public.aircraft_state(reg,type,location,condition,updated_at) values
 ('F-TURN','A320','LFPG',99,now());
insert into public.company_flights(number,dep_airport,arr_airport,dep_utc,block_min,aircraft_type,days) values
 ('LAT951','LFPG','EPWA','08:50',140,'A320',array[1,2,3,4,5,6,7]::smallint[]),
 ('LAT952','EPWA','LFPG','12:00',140,'A320',array[1,2,3,4,5,6,7]::smallint[]),
 ('LAT953','LFPG','EGLL','09:50',75,'A320',array[1,2,3,4,5,6,7]::smallint[]),
 ('LAT954','EGLL','LFPG','16:05',75,'A320',array[1,2,3,4,5,6,7]::smallint[]);
update public.lat_auto_settings set enabled=true,auto_assign_enabled=true;
select set_config('fixture.day',((now() at time zone 'UTC')::date+1)::text,false);
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
select public.lat_auto_set_rule('LFPG','EPWA','A320',null,45,true);
select public.lat_auto_set_rule('EPWA','LFPG','A320',null,45,true);
select public.lat_auto_set_rule('LFPG','EGLL','A320',null,45,true);
select public.lat_auto_set_rule('EGLL','LFPG','A320',null,45,true);
select public.lat_assign_qualify('LAT002','A320',true);
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',false);
select public.lat_roster_calendar((select jsonb_agg(jsonb_build_object('start',d::date::text||'T08:00:00Z','end',d::date::text||'T20:00:00Z','departure','LFPG')) from generate_series(current_setting('fixture.day')::date,current_setting('fixture.day')::date+1,interval '1 day') d));
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
do $$declare d date:=current_setting('fixture.day')::date; p jsonb; a jsonb;begin
 p:=public.lat_roster_preview(d,d+1);
 if jsonb_array_length(p->'rows')<>4 or not exists(select 1 from jsonb_array_elements(p->'rows') x where x->>'flight'='LAT952' and x->>'date'=d::text and x->>'leg'='2') or not exists(select 1 from jsonb_array_elements(p->'rows') x where x->>'flight'='LAT954' and x->>'date'=(d+1)::text) then raise exception 'Expected Warsaw 50-min turnaround and London next day: %',p;end if;
 if public.lat_roster_publish(d,d+1,p)<>4 then raise exception 'publish';end if;
 a:=public.lat_auto_preview(d);
 if (a->>'selected_count')::int<>2 then raise exception 'official did not chain: %',a;end if;
 if not exists(select 1 from jsonb_array_elements(a->'rows') y where y->>'flight'='LAT952' and y->>'occupied_from'=y->>'dep_at' and y->>'status'='candidate') then raise exception 'official shortened preparation missing';end if;
 if (public.lat_auto_confirm(d,a,false)->>'count')::int<>2 then raise exception 'confirmed count';end if;
 a:=public.lat_assign_preview(d);
 if (select count(*) from jsonb_array_elements(a->'rows') y where y->>'status'='candidate')<>1 or not exists(select 1 from jsonb_array_elements(a->'rows') y where y->>'flight'='LAT951' and y->>'status'='candidate') then raise exception 'Unobserved return assignment was allowed, or first sector absent: %',a;end if;
 if (public.lat_assign_commit(d,a)->>'assigned')::int<>1 then raise exception 'first assignment';end if;
end $$;
reset role;
do $$begin
 if exists(select 1 from public.aircraft_bookings) then raise exception 'implicit booking';end if;
 if (select count(*) from public.lat_auto_occurrences where departure_date=current_setting('fixture.day')::date)<>2 then raise exception 'official rows missing';end if;
 if (select count(*) from public.lat_assignments where departure_date=current_setting('fixture.day')::date)<>1 then raise exception 'premature assignment';end if;
end $$;
select 'PASS 50-minute Warsaw turnaround, varied next-day route, exact dated official commit, first assignment only and zero bookings' as result;
select ((now() at time zone 'UTC')::time between time '04:00' and time '22:30') as run_live_fixture \gset
\if :run_live_fixture
select set_config('fixture.today',((now() at time zone 'UTC')::date)::text,false);
select set_config('fixture.return',date_trunc('minute',now()+interval '20 minutes')::text,false);
insert into public.aircraft_state(reg,type,location,condition,updated_at) values
 ('F-CHAIN','A319','EPWA',97,date_trunc('minute',now()-interval '30 minutes'));
insert into public.company_flights(number,dep_airport,arr_airport,dep_utc,block_min,aircraft_type,days) values
 ('LAT961','LFPG','EPWA',to_char((current_setting('fixture.return')::timestamptz-interval '190 minutes') at time zone 'UTC','HH24:MI'),140,'A319',array[1,2,3,4,5,6,7]::smallint[]),
 ('LAT962','EPWA','LFPG',to_char(current_setting('fixture.return')::timestamptz at time zone 'UTC','HH24:MI'),140,'A319',array[1,2,3,4,5,6,7]::smallint[]);
set role authenticated;
select public.lat_auto_set_rule('LFPG','EPWA','A319',null,45,true);
select public.lat_auto_set_rule('EPWA','LFPG','A319',null,45,true);
select public.lat_assign_qualify('LAT003','A319',true);
reset role;
insert into public.lat_assign_availability(pilot_id,departure,starts_at,ends_at,active)
 values('00000000-0000-0000-0000-000000000003','LFPG',current_setting('fixture.return')::timestamptz-interval '235 minutes',current_setting('fixture.return')::timestamptz+interval '260 minutes',true);
update public.lat_crew_rosters set rows=rows||jsonb_build_array(
 jsonb_build_object('date',current_setting('fixture.today'),'flight','LAT961','reg','F-CHAIN','pilot','LAT003','leg',1),
 jsonb_build_object('date',current_setting('fixture.today'),'flight','LAT962','reg','F-CHAIN','pilot','LAT003','leg',2)) where singleton;
insert into public.lat_auto_days(departure_date,selected_count,source_count,ready_aircraft,settings_snapshot) values(current_setting('fixture.today')::date,2,2,1,'{}');
insert into public.lat_auto_occurrences(departure_date,flight_number,departure,arrival,dep_at,arr_at,occupied_from,occupied_until,aircraft_type,source_type,source_at,rule_at,reg,initial_location,initial_state_at,block_min,turn_min,rotation_order)
 select current_setting('fixture.today')::date,f.number,f.dep_airport,f.arr_airport,t.dep,t.dep+interval '140 minutes',t.dep-interval '45 minutes',t.dep+interval '190 minutes',f.aircraft_type,f.aircraft_type,f.updated_at,r.updated_at,'F-CHAIN','LFPG',t.dep-interval '1 hour',140,50,1
 from public.company_flights f join public.lat_auto_route_rules r on r.departure=f.dep_airport and r.arrival=f.arr_airport and r.aircraft_type=f.aircraft_type cross join lateral (select current_setting('fixture.return')::timestamptz-interval '190 minutes' as dep)t where f.number='LAT961';
insert into public.lat_auto_occurrences(departure_date,flight_number,departure,arrival,dep_at,arr_at,occupied_from,occupied_until,aircraft_type,source_type,source_at,rule_at,reg,initial_location,initial_state_at,block_min,turn_min,rotation_order)
 select current_setting('fixture.today')::date,f.number,f.dep_airport,f.arr_airport,t.dep,t.dep+interval '140 minutes',t.dep,t.dep+interval '190 minutes',f.aircraft_type,f.aircraft_type,f.updated_at,r.updated_at,'F-CHAIN','LFPG',t.dep-interval '4 hours',140,50,2
 from public.company_flights f join public.lat_auto_route_rules r on r.departure=f.dep_airport and r.arrival=f.arr_airport and r.aircraft_type=f.aircraft_type cross join lateral (select current_setting('fixture.return')::timestamptz as dep)t where f.number='LAT962';
insert into public.lat_assignments(flight_number,departure_date,departure,arrival,aircraft_type,dep_at,arr_at,occupied_from,occupied_until,reg,pilot_id,availability_id,state_at,programme_at,qualification_at,state,assigned_by)
 select o.flight_number,o.departure_date,o.departure,o.arrival,o.aircraft_type,o.dep_at,o.arr_at,o.occupied_from,o.occupied_until,o.reg,q.pilot_id,v.id,o.initial_state_at,d.generated_at,q.validated_at,'planned',q.pilot_id
 from public.lat_auto_occurrences o join public.lat_auto_days d using(departure_date) join public.lat_assign_qualifications q on q.pilot_id='00000000-0000-0000-0000-000000000003' and q.aircraft_type=o.aircraft_type join public.lat_assign_availability v on v.pilot_id=q.pilot_id where o.flight_number='LAT961';
set role authenticated;
do $$declare p jsonb:=public.lat_assign_preview(current_setting('fixture.today')::date);begin
 if exists(select 1 from jsonb_array_elements(p->'rows') x where x->>'flight'='LAT962' and x->>'status'='candidate') then raise exception 'No actual arrival accepted';end if;
end $$;
reset role;
insert into public.aircraft_log(reg,kind,at,user_id,callsign,dep,arr,minutes) values ('F-CHAIN','vol',date_trunc('minute',now()-interval '30 minutes'),'00000000-0000-0000-0000-000000000003','LAT961','LFPG','EPWA',140);
insert into public.aircraft_bookings(reg,user_id,pseudo,taken_at,until,kind) values ('F-CHAIN','00000000-0000-0000-0000-000000000003','Fixture 3',now()-interval '30 minutes',current_setting('fixture.return')::timestamptz,'maintenance');
set role authenticated;
do $$declare p jsonb;begin
 p:=public.lat_assign_preview(current_setting('fixture.today')::date);
 if not exists(select 1 from jsonb_array_elements(p->'rows') x where x->>'flight'='LAT962' and x->>'status'='candidate' and x->>'pilot'='LAT003') then raise exception 'Proven short return not available: %',p;end if;
 if (public.lat_assign_commit(current_setting('fixture.today')::date,p)->>'assigned')::int<>1 then raise exception 'Return assignment not committed';end if;
end $$;
reset role;
do $$begin
 if (select count(*) from public.aircraft_bookings where reg='F-CHAIN' and kind='maintenance')<>1 then raise exception 'Maintenance changed';end if;
 if (select count(*) from public.lat_assignments where reg='F-CHAIN' and state='planned')<>2 then raise exception 'Confirmed continuation missing';end if;
end $$;
select 'PASS exact arrival proof before confirmed continuation, maintained booking and same pilot' as result;
\endif
