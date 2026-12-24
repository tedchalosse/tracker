\set ON_ERROR_STOP on
\ir programme-restore-postgres.sql
-- The external Discord network and cron scheduler are mocked. No real webhook.
create schema if not exists extensions;
create schema net;
create schema cron;
create table cron.job(jobname text primary key,active boolean default true);
create function cron.schedule(text,text,text) returns bigint language sql as $$insert into cron.job(jobname) values($1) on conflict do nothing returning 1::bigint$$;
create table public.discord_webhooks(kind text primary key,url text);
create table public.discord_planning_msgs(request_id bigint primary key,msg_id text,posted_at timestamptz not null default now());
create table public.discord_planning_state(id int primary key,refreshed_at timestamptz);
insert into public.discord_planning_state values(1,null);
create table public.discord_planning_queue(seq int primary key,body jsonb not null);
create table net._http_response(id bigint primary key,status_code int,content text);
create table public.mock_discord_calls(id bigint generated always as identity primary key,method text,body jsonb,uri text);
create function net.http_post(url text,headers jsonb,body jsonb) returns bigint language sql as $$insert into public.mock_discord_calls(method,uri,body) values('POST',$1,$3) returning id$$;
create function net.http_delete(url text) returns bigint language sql as $$insert into public.mock_discord_calls(method,uri) values('DELETE',$1) returning id$$;
create function extensions.http_patch(varchar,varchar,varchar) returns table(status int,content varchar) language plpgsql as $$begin insert into public.mock_discord_calls(method,uri,body) values('PATCH',$1,$2::jsonb);return query select 200, jsonb_build_object('id',regexp_replace($1,'.*/',''))::varchar;end$$;
\ir ../supabase/discord-official-board.sql
\ir ../supabase/discord-official-board.sql
do $$begin if exists(select 1 from public.mock_discord_calls) or (select count(*) from cron.job)<>1 then raise exception 'Installation sent network request or duplicated cron';end if;end$$;
insert into public.discord_webhooks values('planning','https://discord.com/api/webhooks/123456789012345678/TESTTOKENABCDEF0123456789');
-- A fresh, uniquely identified fixture aircraft/occurrence. No actual MSFS traffic.
insert into public.aircraft_state(reg,type,location,condition,updated_at) values('F-DBRD','A320','LFPG',100,now());
insert into public.lat_auto_days(departure_date,selected_count,source_count,ready_aircraft,settings_snapshot) values((now() at time zone 'UTC')::date,0,0,1,'{}') on conflict do nothing;
select set_config('fixture.discord_dep',date_trunc('minute',now()-interval '1 minute')::text,false);
insert into public.lat_auto_occurrences(departure_date,flight_number,departure,arrival,dep_at,arr_at,occupied_from,occupied_until,aircraft_type,source_type,source_at,rule_at,reg,initial_location,initial_state_at,block_min,turn_min,rotation_order)
select (d at time zone 'UTC')::date,'LAT9799','LFPG','LFBO',d,d+interval '90 minutes',d-interval '45 minutes',d+interval '135 minutes','A320','A320',now(),now(),'F-DBRD','LFPG',now(),90,45,1 from (select current_setting('fixture.discord_dep')::timestamptz d)x;
-- A matching fixture allocation with correct owner and booking; disabled user trigger
-- only for populating this synthetic legacy source, never for tested RPC.
insert into auth.users values('00000000-0000-0000-0000-000000000099');
insert into public.pilots(id,pseudo,is_admin,banned,created_at) values('00000000-0000-0000-0000-000000000099','Privé @everyone',false,false,now());
insert into public.tracker_pilots(pilot_id,state) values('00000000-0000-0000-0000-000000000099','active');
insert into public.lat_assign_qualifications(pilot_id,aircraft_type,active) values('00000000-0000-0000-0000-000000000099','A320',true);
insert into public.lat_assign_availability(pilot_id,departure,starts_at,ends_at) values('00000000-0000-0000-0000-000000000099','LFPG',now()-interval '2 hours',now()+interval '6 hours');
alter table public.lat_assignments disable trigger lat_auto_assignment_guard;
insert into public.lat_assignments(flight_number,departure_date,departure,arrival,aircraft_type,dep_at,arr_at,occupied_from,occupied_until,reg,pilot_id,availability_id,state_at,programme_at,qualification_at,state)
select o.flight_number,o.departure_date,o.departure,o.arrival,o.aircraft_type,o.dep_at,o.arr_at,o.occupied_from,o.occupied_until,o.reg,v.pilot_id,v.id,now(),now(),now(),'planned' from public.lat_auto_occurrences o cross join public.lat_assign_availability v where o.flight_number='LAT9799' and v.pilot_id='00000000-0000-0000-0000-000000000099';
alter table public.lat_assignments enable trigger lat_auto_assignment_guard;
insert into public.aircraft_bookings(reg,user_id,pseudo,taken_at,until,kind) values('F-DBRD','00000000-0000-0000-0000-000000000099','Fixture',now()-interval '20 minutes',now()+interval '4 hours','vol');
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',false);
do $$begin if public.lat_discord_observe('LAT9799',current_setting('fixture.discord_dep')::timestamptz,'F-DBRD','LFPG','LFBO','A320') then raise exception 'foreign observed sector accepted';end if;
begin perform public.discord_planning_pump();raise exception 'public worker';exception when insufficient_privilege then null;end;end$$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000099',false);
do $$begin if public.lat_discord_observe('LAT9799',current_setting('fixture.discord_dep')::timestamptz,'F-DBRD','LFPG','LFMN','A320') then raise exception 'wrong route accepted';end if;
if not public.lat_discord_observe('LAT9799',current_setting('fixture.discord_dep')::timestamptz,'F-DBRD','LFPG','LFBO','A320') then raise exception 'exact voluntary signal rejected';end if;end$$;
reset role;
do $$declare b jsonb;begin
 b:=public.lat_discord_board_body(now());
 if b::text not like '%LAT9799%En vol%' or b::text like '%Privé%' or b::text like '%00000000-0000%' or b::text like '%Suggestions de vols%' then raise exception 'bad official board %',b;end if;
 if public.discord_planning_refresh(true)<>0 or exists(select 1 from public.mock_discord_calls) then raise exception 'trigger made HTTP request';end if;
 if public.discord_planning_pump()<>1 then raise exception 'initial POST missing';end if;
 if public.discord_planning_pump()<>0 or (select count(*) from public.mock_discord_calls where method='POST')<>1 then raise exception 'unconfirmed POST dupe';end if;
end$$;
insert into net._http_response values((select id from public.mock_discord_calls where method='POST'),200,'{"id":"123456789012345678"}');
do $$begin if public.discord_planning_pump()<>0 or (select count(*) from public.mock_discord_calls)<>1 then raise exception 'no-change spam';end if;end$$;
update public.lat_discord_airborne set seen_at=now()-interval '4 minutes' where flight_number='LAT9799';
do $$declare result int;begin if public.lat_discord_board_body(now())::text not like '%LAT9799%À confirmer%' then raise exception 'stale signal treated as airborne';end if;
 result:=public.discord_planning_pump();if result<>1 or (select count(*) from public.mock_discord_calls where method='PATCH' and uri like '%/messages/123456789012345678')<>1 then raise exception 'same ID not patched: result %, state %, calls %',result,(select to_jsonb(s) from public.discord_planning_state s),(select jsonb_agg(method) from public.mock_discord_calls);end if;
 if public.discord_planning_pump()<>0 then raise exception 'identical PATCH repeated';end if;
end$$;
insert into public.aircraft_log(reg,kind,at,callsign,dep,arr,minutes) values('F-DBRD','vol',now(),'LAT9799','LFPG','LFBO',90);
do $$declare result int;begin if public.lat_discord_board_body(now())::text not like '%LAT9799%Arrivé%' then raise exception 'actual log not visible';end if;
 result:=public.discord_planning_pump();if result<>1 or (select count(*) from public.mock_discord_calls where method='POST')<>1 then raise exception 'arrival republished: result %, state %',result,(select to_jsonb(s) from public.discord_planning_state s);end if;end$$;
insert into public.lat_programme_cancellations(departure_date,flight_number,reg,reason,occurrence,aircraft_snapshot) values((now() at time zone 'UTC')::date,'LAT9797','F-DBRD','future',jsonb_build_object('departure','LFPG','arrival','EGLL','dep_at',now()+interval '20 minutes','arr_at',now()+interval '95 minutes','aircraft_type','A320'),'{}');
do $$begin if public.lat_discord_board_body(now())::text not like '%LAT9797%Annulé%' then raise exception 'archive not shown';end if;end$$;
update public.lat_programme_cancellations set reprogrammed_at=now() where flight_number='LAT9797';
do $$begin if public.lat_discord_board_body(now())::text like '%LAT9797%' then raise exception 'reprogrammed archive duplicated';end if;end$$;
\echo PASS official dated board, no names/coordinates, exact owner/route, fresh status, verified arrival, one PATCH target, no duplicate POST and no network at installation.
