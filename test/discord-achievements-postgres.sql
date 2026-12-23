\set ON_ERROR_STOP on
create role anon;
create role authenticated;
create schema auth;
create schema net;
create function auth.uid() returns uuid language sql stable as $$
 select nullif(current_setting('app.test_uid',true),'')::uuid
$$;
grant usage on schema auth to authenticated;
grant execute on function auth.uid() to authenticated;
create table public.pilots(id uuid primary key,pseudo text,banned boolean default false,is_admin boolean default false);
create table public.tracker_pilots(pilot_id uuid primary key,number bigint,state text);
create table public.company_flight_log(user_id uuid,flight_number text,flight_min int,landing_rate int,aircraft_type text,arr text,dep text,on_time boolean);
create table public.discord_webhooks(kind text primary key check(kind in('vols','rapports','planning','flotte')),url text);
create function public.discord_clean(t text,n int) returns text language sql immutable as $$select left(replace(t,'@','@'||chr(8203)),n)$$;
create table net._http_response(id bigint,status_code int,timed_out boolean,error_msg text,created timestamptz default now());
create table net.mock_calls(id bigserial primary key,url text,body jsonb);
create function net.http_post(url text,body jsonb default '{}',params jsonb default '{}',headers jsonb default '{}',timeout_milliseconds int default 2000) returns bigint language sql as $$
 insert into net.mock_calls(url,body) values($1,$2) returning id
$$;
\ir ../supabase/discord-achievements.sql
insert into public.pilots(id,pseudo) values('00000000-0000-0000-0000-000000000001','Test @everyone'),('00000000-0000-0000-0000-000000000002','Autre');
insert into public.tracker_pilots values('00000000-0000-0000-0000-000000000001',1,'active'),('00000000-0000-0000-0000-000000000002',2,'pending');
insert into public.company_flight_log values('00000000-0000-0000-0000-000000000001','LAT100',60,-100,'A320','LFQQ','LFPG',true);
set role authenticated;
set app.test_uid='00000000-0000-0000-0000-000000000001';
do $$begin
 if public.discord_achievements(array['premier-vol'],'LAT002')->>'error' is null then raise exception 'wrong matricule';end if;
 if public.discord_achievements(array['premier-vol'],'LAT001')->'statuses'->>'premier-vol' is distinct from 'no_webhook' then raise exception 'no webhook incorrect';end if;
 if public.discord_achievements(array['vols-10'],'LAT001')->'statuses'->>'vols-10' is distinct from 'evidence' then raise exception 'fake badge';end if;
 begin perform * from public.discord_achievement_posts;raise exception 'ledger exposed';exception when insufficient_privilege then null;end;
end$$;
reset role;
insert into public.discord_webhooks values('succes','https://discord.com/api/webhooks/123/fake-test-only');
set role authenticated;
do $$declare a jsonb;begin
 a:=public.discord_achievements(array['premier-vol','premier-lat','hacked id'],'LAT001');
 if a->'statuses'->>'premier-vol' is distinct from 'pending' or a->'statuses'->>'premier-lat' is distinct from 'pending' or a->'statuses'->>'hacked id' is distinct from 'invalid' then raise exception 'bad enqueue %',a;end if;
 a:=public.discord_achievements(array['premier-vol','premier-lat'],'LAT001');
 if a->'statuses'->>'premier-vol' is distinct from 'pending' then raise exception 'premature delivery';end if;
end$$;
reset role;
do $$begin
 if (select count(*) from net.mock_calls)<>1 then raise exception 'duplicate post';end if;
 if exists(select 1 from net.mock_calls where body::text like '%hacked id%') then raise exception 'client text leaked';end if;
end$$;
insert into net._http_response(id,status_code,timed_out) select id,200,false from net.mock_calls;
set role authenticated;
do $$begin
 if public.discord_achievements(array['premier-vol','premier-lat'],'LAT001')->'statuses'->>'premier-vol' is distinct from 'sent' then raise exception 'confirmed post not marked';end if;
end$$;
set app.test_uid='00000000-0000-0000-0000-000000000002';
do $$begin
 if public.discord_achievements(array['premier-vol'],'LAT002')->>'error' is null then raise exception 'pending pilot allowed';end if;
end$$;
reset role;
do $$begin if (select count(*) from net.mock_calls)<>1 then raise exception 'duplicate after confirmation';end if;end$$;
select 'Configuration, consent-independent RPC security, grouped dedup and confirmed delivery OK' as result;

-- A new installation/migration can be reapplied without resetting existing sends.
\ir ../supabase/discord-achievements.sql
insert into public.company_flight_log
select '00000000-0000-0000-0000-000000000001', ' lat'||i||' ',60,-100,'A320','LFQQ','LFPG',true from generate_series(101,123) i;
insert into public.company_flight_log values
('00000000-0000-0000-0000-000000000001','LAT 124',60,-100,'A320','LFQQ','LFPG',true),
('00000000-0000-0000-0000-000000000002','LAT124',60,-100,'B77W','RJTT','LFPG',true);
set role authenticated;
set app.test_uid='00000000-0000-0000-0000-000000000001';
do $$declare a jsonb;begin
 a:=public.discord_achievements(array['vols-lat-25','premier-777','orient'],'LAT001');
 if a->'proofs'->'vols-lat-25'->>'value' is distinct from '24' or a->'proofs'->'vols-lat-25'->>'target' is distinct from '25' or a->'statuses'->>'vols-lat-25' is distinct from 'evidence' then raise exception '24/25 invalid %',a;end if;
 if a->'proofs'->'premier-777'->>'value' is distinct from '0' or a->'proofs'->'orient'->>'value' is distinct from '0' then raise exception 'cross-pilot bleed %',a;end if;
 begin perform public.discord_achievement_proof('00000000-0000-0000-0000-000000000002','premier-vol');raise exception 'helper exposed';exception when insufficient_privilege then null;end;
end$$;
reset role;
insert into public.company_flight_log values
('00000000-0000-0000-0000-000000000001','LAT124',60,-100,'B77W','RJTT','LFPG',true);
set role authenticated;
do $$declare a jsonb;begin
 a:=public.discord_achievements(array['vols-lat-25','premier-777','orient'],'LAT001');
 if a->'proofs'->'vols-lat-25'->>'eligible' is distinct from 'true' or a->'proofs'->'premier-777'->>'eligible' is distinct from 'true' or a->'proofs'->'orient'->>'eligible' is distinct from 'true' then raise exception 'legitimate evidence rejected %',a;end if;
 if a->'statuses'->>'vols-lat-25'='sent' then raise exception 'false confirmation';end if;
 if public.discord_achievements(array['premier-vol'],'LAT001')->'statuses'->>'premier-vol' is distinct from 'sent' then raise exception 'migration reset prior ledger';end if;
end$$;
reset role;
select 'Reconciliation 24/25→25/25, account isolation and migration idempotence OK' as result;
