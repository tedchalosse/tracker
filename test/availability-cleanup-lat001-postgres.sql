\set ON_ERROR_STOP on
\ir roster-optimal-forecast-postgres.sql
-- Extend the mock scheduler (no network or real cron).
alter table cron.job add column schedule text;
alter table cron.job add column command text;
alter table cron.job add column username text not null default current_user;
create or replace function cron.schedule(text,text,text) returns bigint language sql as $$insert into cron.job(jobname,schedule,command) values($1,$2,$3) on conflict do nothing returning 1::bigint$$;
-- Use known actor identities from the existing isolated company fixture.
select set_config('fixture.cleanup_owner',(select pilot_id::text from public.tracker_pilots where number=1),false);
select set_config('fixture.cleanup_other',(select pilot_id::text from public.tracker_pilots where number=2),false);
-- Scope clarity: seed six unique test rows; the other pilot must survive.
insert into public.lat_assign_availability(pilot_id,starts_at,ends_at,departure,active) values
(current_setting('fixture.cleanup_owner')::uuid,now()-interval '10 days',now()-interval '10 days'+interval '1 hour','ZZA1',false),
(current_setting('fixture.cleanup_owner')::uuid,now()-interval '9 days',now()-interval '9 days'+interval '1 hour','ZZA2',true),
(current_setting('fixture.cleanup_owner')::uuid,now()+interval '30 days',now()+interval '30 days 1 hour','ZZA3',true),
(current_setting('fixture.cleanup_owner')::uuid,now()-interval '8 days',now()-interval '8 days'+interval '3 hours','ZZA4',false),
(current_setting('fixture.cleanup_owner')::uuid,now()-interval '7 days',now()-interval '7 days'+interval '3 hours','ZZA5',true),
(current_setting('fixture.cleanup_other')::uuid,now()-interval '10 days',now()-interval '10 days'+interval '1 hour','ZZA6',false),
(current_setting('fixture.cleanup_owner')::uuid,now()+interval '9 days',now()+interval '9 days 1 hour','ZZA7',false),
(current_setting('fixture.cleanup_owner')::uuid,now()-interval '25 days',now()-interval '25 days'+interval '1 hour','ZZA9',false);
-- ON DELETE CASCADE protection, including a released (not just active) assignment.
insert into public.lat_assignments(flight_number,departure_date,departure,arrival,aircraft_type,dep_at,arr_at,occupied_from,occupied_until,reg,pilot_id,availability_id,state_at,programme_at,qualification_at,state)
select 'LAT9890',((a.starts_at+interval '1 hour') at time zone 'UTC')::date,'ZZA4','LFPG','A320',a.starts_at+interval '1 hour',a.starts_at+interval '2 hours',a.starts_at,a.ends_at,(select reg from public.aircraft_state where type='A320' order by reg limit 1),a.pilot_id,a.id,now(),now(),now(),'released' from public.lat_assign_availability a where a.departure='ZZA4';
-- The real 24h calendar FK must not become null, even for an old inactive day.
insert into public.lat_flex_days(pilot_id,day,base,active,window_id) select pilot_id,(starts_at at time zone 'UTC')::date,departure,false,id from public.lat_assign_availability where departure='ZZA9';
-- Record an expired active availability that still justifies a published manual service.
insert into public.lat_crew_rosters(singleton,first_day,last_day,rows) select true,(now() at time zone 'UTC')::date,(now() at time zone 'UTC')::date,'[]'::jsonb where not exists(select 1 from public.lat_crew_rosters);
update public.lat_crew_rosters set rows=rows||(select jsonb_build_array(jsonb_build_object('pilot','LAT001','presentation',starts_at,'release_at',ends_at,'flex_day',false)) from public.lat_assign_availability where departure='ZZA5');
select set_config('fixture.cleanup_assignment',(select md5(to_jsonb(x)::text) from public.lat_assignments x where flight_number='LAT9890'),false);
select set_config('fixture.cleanup_other_rows',(select md5(string_agg(to_jsonb(x)::text,E'\n' order by id)) from public.lat_assign_availability x where pilot_id<>current_setting('fixture.cleanup_owner')::uuid),false);
\ir ../supabase/availability-cleanup-lat001.sql
\ir ../supabase/availability-cleanup-lat001.sql
do $$begin
 if exists(select 1 from public.lat_assign_availability where departure in ('ZZA1','ZZA2','ZZA7')) then raise exception 'Unused withdrawn/expired rows survived';end if;
 if (select count(*) from public.lat_assign_availability where departure in ('ZZA3','ZZA4','ZZA5','ZZA6','ZZA9'))<>5 then raise exception 'Active or linked or other owner deleted';end if;
 if not exists(select 1 from public.lat_flex_days f join public.lat_assign_availability a on a.id=f.window_id where a.departure='ZZA9') then raise exception '24h window FK mutated';end if;
 if (select md5(to_jsonb(x)::text) from public.lat_assignments x where flight_number='LAT9890') is distinct from current_setting('fixture.cleanup_assignment') then raise exception 'Cascade lost assignment';end if;
 if (select md5(string_agg(to_jsonb(x)::text,E'\n' order by id)) from public.lat_assign_availability x where pilot_id<>current_setting('fixture.cleanup_owner')::uuid) is distinct from current_setting('fixture.cleanup_other_rows') then raise exception 'Other pilot modified';end if;
 if (select count(*) from cron.job)<>2 or not exists(select 1 from cron.job where jobname='lat-cleanup-availability-lat001' and schedule='*/15 * * * *' and active) then raise exception 'Wrong cron or duplicate';end if;
end $$;
-- Any new FK cascade not known to the guard blocks the cleanup atomically.
create table public.cleanup_unknown_fk(id bigint references public.lat_assign_availability(id) on delete cascade);
insert into public.lat_assign_availability(pilot_id,starts_at,ends_at,departure,active) values(current_setting('fixture.cleanup_owner')::uuid,now()-interval '11 days',now()-interval '11 days'+interval '1 hour','ZZA8',false);
insert into public.cleanup_unknown_fk select id from public.lat_assign_availability where departure='ZZA8';
do $$begin
 begin perform public.lat_availability_cleanup_own_unused(current_setting('fixture.cleanup_owner')::uuid);raise exception 'Unknown FK not detected';exception when raise_exception then if sqlerrm<>'LAT_DEPENDANCES_A_VERIFIER' then raise;end if;end;
 if not exists(select 1 from public.lat_assign_availability where departure='ZZA8') or (select count(*) from public.cleanup_unknown_fk)<>1 then raise exception 'Unknown FK cascade';end if;
end $$;
drop table public.cleanup_unknown_fk;
select public.lat_availability_cleanup_own_unused(current_setting('fixture.cleanup_owner')::uuid);
do $$begin if exists(select 1 from public.lat_assign_availability where departure='ZZA8') then raise exception 'Automatic rerun not working';end if;end $$;
\echo PASS scoped permanent cleanup, all dependent and 24h window and active rows preserved, other pilot unchanged, unknown FK guarded, repeat cron single, no data elsewhere.
