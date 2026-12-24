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
delete from public.aircraft_state;
insert into public.aircraft_state(reg,type,location,condition,updated_at) values ('F-ROST','A320','LFPG',95,now()),('F-NA','A320','LFPG',52,now());
insert into public.company_flights(number,dep_airport,arr_airport,dep_utc,block_min,aircraft_type,days) values
 ('LAT901','LFPG','LFMN','08:00',90,'A320',array[1,2,3,4,5,6,7]::smallint[]),('LAT902','LFMN','LFPG','11:30',90,'A320',array[1,2,3,4,5,6,7]::smallint[]),('LAT903','LFPG','LFBO','23:30',90,'A320',array[1,2,3,4,5,6,7]::smallint[]);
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
