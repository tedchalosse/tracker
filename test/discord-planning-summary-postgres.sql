\set ON_ERROR_STOP on
do $$begin create role anon;exception when duplicate_object then null;end$$;
do $$begin create role authenticated;exception when duplicate_object then null;end$$;
create schema net; create schema extensions;
create table public.pilots(id uuid primary key,pseudo text,banned boolean);
create table public.aircraft_state(reg text primary key,type text,location text,active boolean,condition numeric,since_check int,pending_maint int,pending_hard bool);
create table public.aircraft_bookings(reg text primary key,until timestamptz,kind text);
create table public.discord_pilot_days(pilot_id uuid primary key,flights jsonb,updated_at timestamptz,label text);
create table public.discord_webhooks(kind text primary key,url text);
create table public.discord_planning_state(id int primary key,refreshed_at timestamptz,last_error text);
insert into public.discord_planning_state(id) values(1);
create table public.discord_planning_msgs(request_id bigint primary key,msg_id text,posted_at timestamptz default now());
create table public.discord_planning_queue(seq int primary key,body jsonb);
create table net._http_response(id bigint,status_code int,content text);
create table net.mock_calls(id bigserial primary key,method text,url text,body jsonb);
create function net.http_post(url text,body jsonb default '{}',params jsonb default '{}',headers jsonb default '{}',timeout_milliseconds int default 2000) returns bigint language sql as $$insert into net.mock_calls(method,url,body) values('POST',$1,$2) returning id$$;
create function net.http_delete(url text) returns bigint language sql as $$insert into net.mock_calls(method,url) values('DELETE',$1) returning id$$;
insert into public.discord_webhooks values('planning','https://discord.com/api/webhooks/123/fake-test-only');
\ir ../supabase/discord-planning-summary.sql
insert into public.pilots values('00000000-0000-0000-0000-000000000001','Secret @everyone',false),('00000000-0000-0000-0000-000000000002','Banni',true),('00000000-0000-0000-0000-000000000003','Stale',false);
insert into public.aircraft_state values
('F-A319','A319','LFPG',true,90,100,0,false),('F-A320','A320','LFPG',true,90,100,0,false),('F-A321','A321','LFPG',true,90,100,0,false),('F-A359','A359','LFPG',true,90,100,0,false),('F-B738','B738','LFPG',true,90,100,0,false),('F-B38M','B38M','LFPG',true,90,100,0,false),('F-B77W','B77W','LFPG',true,90,100,0,false),
('F-RES1','A320','LFPG',true,90,100,0,false),('F-MAINT','A320','LFPG',true,90,100,0,false),('F-LOW','A320','LFPG',true,50,100,0,false),('F-PEND','A320','LFPG',true,90,100,20,false),('F-UNK','OTHER','LFPG',true,90,100,0,false),('F-RET','A320','LFPG',false,90,100,0,false);
insert into public.aircraft_bookings values('F-RES1',now()+interval '1 hour','vol'),('F-MAINT',now()+interval '1 hour','maintenance');
insert into public.discord_pilot_days values('00000000-0000-0000-0000-000000000001',(
 select jsonb_agg(jsonb_build_object('reg',reg,'type',type,'dep','LFPG','arr','LF'||lpad(n::text,2,'0'),'dep_ms',round(extract(epoch from (now()+interval '30 min'))*1000)::text,'grp',reg||' · Court-courrier'))
 from (select reg,type,row_number() over(order by reg) n from public.aircraft_state) x),now(),'Rotations du jour');
update public.discord_pilot_days set flights=flights||jsonb_build_array(
 jsonb_build_object('reg','F-A320','type','A320','dep','LFPG','arr','ZZZZ','dep_ms',round(extract(epoch from (now()+interval '10 min'))*1000)::text,'grp','F-A320 · ma journée'),
 jsonb_build_object('reg','F-A320','type','A320','dep','RJTT','arr','XXXX','dep_ms',round(extract(epoch from (now()+interval '10 min'))*1000)::text,'grp','F-A320 · Court-courrier')) where pilot_id='00000000-0000-0000-0000-000000000001';
insert into public.discord_pilot_days values
('00000000-0000-0000-0000-000000000002',jsonb_build_array(jsonb_build_object('reg','F-A320','type','A320','dep','LFPG','arr','BBBB','dep_ms',round(extract(epoch from (now()+interval '10 min'))*1000)::text,'grp','F-A320 · Court-courrier')),now(),'Rotations du jour'),
('00000000-0000-0000-0000-000000000003',jsonb_build_array(jsonb_build_object('reg','F-A320','type','A320','dep','LFPG','arr','CCCC','dep_ms',round(extract(epoch from (now()+interval '10 min'))*1000)::text,'grp','F-A320 · Court-courrier')),now()-interval '3 hours','Rotations du jour');
do $$declare b jsonb; d text; sent int; next_sent int;begin
 if (select count(*) from net.mock_calls)<>0 then raise exception 'migration sent a message';end if;
 b:=public.discord_planning_summary_body(now()); d:=b->'embeds'->0->>'description';
 if jsonb_array_length(b->'embeds')<>1 or b->'allowed_mentions'->'parse' is distinct from '[]'::jsonb then raise exception 'invalid payload %',b;end if;
 if d not like '7 avion(s) disponible(s) sur 12 actifs%' or d not like '%A359 : 1/1%' or d not like '%B77W : 1/1%' or d not like '%1 disponibilité(s) inconnue(s)%' then raise exception 'wrong counts %',d;end if;
 if (length(d)-length(replace(d,'•','')))<>4 or d ~ 'F-RES1|F-MAINT|F-LOW|F-PEND|F-RET|F-UNK|ZZZZ|XXXX|BBBB|CCCC|Secret|@everyone' then raise exception 'invalid proposals %',d;end if;
 sent:=public.discord_planning_refresh(true);next_sent:=public.discord_planning_pump();if sent<>1 or next_sent<>0 then raise exception 'post/dedup failed';end if;
end$$;
insert into net._http_response select id,200,'{"id":"123456789012345678"}' from net.mock_calls where method='POST';
do $$declare sent int; n int;begin sent:=public.discord_planning_pump();select count(*) into n from net.mock_calls;if sent<>0 or n<>1 then raise exception 'same content reposted';end if;end$$;
insert into public.aircraft_state values('F-NEW','A359','LFPG',true,90,100,0,false);
update public.discord_planning_state set summary_posted_at=now()-interval '4 minutes';
do $$begin perform public.discord_planning_pump(); perform public.discord_planning_pump(); if (select count(*) from net.mock_calls where method='DELETE')<>1 or (select count(*) from net.mock_calls where method='POST')<>1 then raise exception 'duplicate before deletion response';end if;end$$;
insert into net._http_response select id,204,'{}' from net.mock_calls where method='DELETE';
do $$declare sent int; n int;begin sent:=public.discord_planning_pump();select count(*) into n from net.mock_calls where method='POST';if sent<>1 or n<>2 then raise exception 'new fleet did not update: sent %, posts %, msgs %, state %',sent,n,(select jsonb_agg(to_jsonb(x)) from public.discord_planning_msgs x),(select to_jsonb(x) from public.discord_planning_state x);end if;end$$;
\ir ../supabase/discord-planning-summary.sql
do $$declare sent int;n int;begin sent:=public.discord_planning_pump();select count(*) into n from net.mock_calls where method='POST';if sent<>0 or n<>2 then raise exception 'migration lost pending message';end if;end$$;
set role authenticated;
do $$begin begin perform public.discord_planning_summary_body(now()); raise exception 'helper accessible';exception when insufficient_privilege then null;end;begin perform public.discord_planning_refresh(true);raise exception 'refresh accessible';exception when insufficient_privilege then null;end;end$$;
reset role;
select 'Compact summary, availability, stale/privacy filters, dedup and confirmation lifecycle OK' as result;
