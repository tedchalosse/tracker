\set ON_ERROR_STOP on
\ir interrupted-flight-postgres.sql
\ir ../supabase/fleet-programme-recovery.sql
\ir ../supabase/fleet-programme-recovery.sql
-- Full-stack isolated fixtures. No production data.
insert into public.aircraft_state(reg,type,location,condition,minutes,cycles,updated_at) values
 ('F-SAFE','A320','ZYSA',92,123,3,now()-interval '2 days');
insert into public.lat_auto_days(departure_date,selected_count,source_count,ready_aircraft,settings_snapshot) values(current_date-1,0,10,1,'{}') on conflict do nothing;
insert into public.lat_auto_occurrences(departure_date,flight_number,departure,arrival,dep_at,arr_at,occupied_from,occupied_until,aircraft_type,source_type,source_at,rule_at,reg,initial_location,initial_state_at,block_min,turn_min,rotation_order)
 select current_date-1,x.flight,x.dep,x.arr,d,d+interval '1 hour',d-interval '45 minutes',d+interval '1 hour 45 minutes','A320','A320',now(),now(),'F-SAFE','ZYSA',now()-interval '2 days',60,45,x.n
 from (values('LAT9921','ZYSA','ZYSB',1),('LAT9922','ZYSB','ZYSA',2))x(flight,dep,arr,n) cross join lateral(select ((current_date-1)::timestamp at time zone 'UTC')+make_interval(hours=>x.n*3) d)t;
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000811',false);
do $$begin
 begin perform public.lat_fleet_recovery_read('F-SAFE');raise exception 'ordinary pilot read';exception when insufficient_privilege then null;end;
 begin perform public.lat_fleet_recovery_confirm('{}',true);raise exception 'ordinary pilot wrote';exception when insufficient_privilege then null;end;
 begin perform public.lat_empty_day_rebuild(current_date);raise exception 'ordinary pilot rebuilt';exception when insufficient_privilege then null;end;
 begin perform public.lat_roster_personal_engine(current_date+1,current_date+2);raise exception 'private engine exposed';exception when insufficient_privilege then null;end;
end $$;
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
do $$declare q jsonb;begin
 q:=public.lat_fleet_recovery_read('F-SAFE');
 if q->>'status' is distinct from 'eligible' or jsonb_array_length(q->'rows')<>2 then raise exception 'expected both expired rows %',q;end if;
 perform set_config('fixture.fleet_quote',q::text,false);
 begin perform public.lat_fleet_recovery_confirm(q,false);raise exception 'No attestation accepted';exception when invalid_parameter_value then null;end;
 if public.lat_fleet_recovery_read('F-INTR')->>'status' not in ('NOT_NEEDED','eligible') then raise exception 'Already reconciled flight not recognised';end if;
end $$;
reset role;
insert into public.aircraft_bookings(reg,user_id,pseudo,taken_at,until,kind) values ('F-SAFE','00000000-0000-0000-0000-000000000811','Fixture',now(),now()+interval '1 hour','vol');
set role authenticated;
do $$begin
 if public.lat_fleet_recovery_read('F-SAFE')->>'status' is distinct from 'RESERVATION_A_VERIFIER' then raise exception 'booking not guarded';end if;
 if public.lat_fleet_recovery_confirm(current_setting('fixture.fleet_quote')::jsonb,true)->>'status'<>'changed' then raise exception 'stale quote accepted';end if;
end $$;
reset role;
delete from public.aircraft_bookings where reg='F-SAFE';
set role authenticated;
do $$declare q jsonb;r jsonb;begin
 q:=public.lat_fleet_recovery_read('F-SAFE');r:=public.lat_fleet_recovery_confirm(q,true);
 if r->>'status' is distinct from 'reconciled' or (r->>'archived')::int<>2 or r->>'airport' is distinct from 'ZYSA' then raise exception 'recovery failure %',r;end if;
 if public.lat_fleet_recovery_confirm(q,true)->>'status'<>'changed' then raise exception 'duplicate confirmation';end if;
end $$;
reset role;
do $$begin
 if exists(select 1 from public.lat_auto_occurrences where reg='F-SAFE') or (select count(*) from public.lat_programme_cancellations where reg='F-SAFE' and reason='unflown')<>2 or
 not exists(select 1 from public.aircraft_state where reg='F-SAFE' and location='ZYSA' and minutes=123 and cycles=3 and condition=92 and updated_at>=now()-interval '2 minutes') or
 exists(select 1 from public.aircraft_log where reg='F-SAFE' and kind='vol') then raise exception 'Wrong fleet recovery effects';end if;
end $$;

-- Privacy: same engine as the admin forecast, only authenticated pilot's rows.
select set_config('fixture.personal_id',public.lat_assign_matricule('00000000-0000-0000-0000-000000000084'),false);
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000084',false);
do $$declare r jsonb; who text:=current_setting('fixture.personal_id');begin
 r:=public.lat_roster_personal_preview();
 if r->>'mode' is distinct from 'personal-preview' or (r->>'published')::boolean is distinct from false or exists(select 1 from jsonb_array_elements(r->'rows') x where x->>'pilot'<>who) then raise exception 'wrong personal preview or leakage';end if;
end $$;
reset role;

-- Positive/negative empty-day recovery: replace only test-fixture data of
-- today's isolated date, then prove no reset when not eligible or nonempty.
delete from public.lat_late_dispatches where departure_date=current_date;
delete from public.lat_auto_occurrences where departure_date=current_date;
delete from public.lat_assignments where departure_date=current_date;
delete from public.lat_programme_cancellations where departure_date=current_date;
delete from public.lat_auto_days where departure_date=current_date;
insert into public.lat_auto_days(departure_date,selected_count,source_count,ready_aircraft,settings_snapshot) values(current_date,0,1,0,'{}');
update public.aircraft_state set active=false;
select set_config('fixture.empty_day',(select to_jsonb(x)::text from public.lat_auto_days x where departure_date=current_date),false);
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
do $$declare r jsonb;begin
 r:=public.lat_empty_day_rebuild(current_date);
 if r->>'status' is distinct from 'empty' then raise exception 'empty retry not safe %',r;end if;
end $$;
reset role;
do $$begin
 if (select to_jsonb(x)::text from public.lat_auto_days x where departure_date=current_date) is distinct from current_setting('fixture.empty_day') or exists(select 1 from public.lat_empty_day_rebuilds where departure_date=current_date) then raise exception 'zero retry did mutate';end if;
end $$;
-- One actual admissible synthetic catalogue route; valid during ordinary CI UTC daytime.
update public.aircraft_state set active=true where reg='F-SAFE';
insert into public.company_flights(number,dep_airport,arr_airport,dep_utc,block_min,aircraft_type,days) values
 ('LAT9923','ZYSA','ZYSC',to_char((now()+interval '2 hours') at time zone 'UTC','HH24:MI'),60,'A320',array[1,2,3,4,5,6,7]::smallint[]);
set role authenticated;
select public.lat_auto_set_rule('ZYSA','ZYSC','A320',null,45,true);
do $$declare r jsonb;begin
 if extract(hour from now() at time zone 'UTC')>=22 then return;end if;
 r:=public.lat_empty_day_rebuild(current_date);
 if r->>'status' is distinct from 'rebuilt' or (r->>'count')::int<1 then raise exception 'safe retry failed %',r;end if;
 if public.lat_empty_day_rebuild(current_date)->>'status' <> 'blocked' then raise exception 'nonempty day overwritten';end if;
end $$;
reset role;
do $$begin
 if extract(hour from now() at time zone 'UTC')>=22 then return;end if;
 if not exists(select 1 from public.lat_empty_day_rebuilds where departure_date=current_date and sector_count>0) or not exists(select 1 from public.lat_auto_occurrences where departure_date=current_date and reg='F-SAFE') then raise exception 'new day or audit missing';end if;
end $$;
\echo PASS fleet-only attestation, blocking booking, zero flight metrics, private prospective planning, empty-day transaction rollback and regeneration.
