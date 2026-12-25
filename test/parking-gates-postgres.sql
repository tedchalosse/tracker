\set ON_ERROR_STOP on
\ir roster-optimal-forecast-postgres.sql
\ir ../supabase/parking-gates.sql
\ir ../supabase/parking-gates.sql
-- New isolated aircraft with a real completion from the existing finish RPC.
insert into auth.users values ('00000000-0000-0000-0000-000000000091'),('00000000-0000-0000-0000-000000000092');
insert into public.pilots(id,pseudo,is_admin,banned,created_at) values
 ('00000000-0000-0000-0000-000000000091','Gate test pilot',false,false,now()),
 ('00000000-0000-0000-0000-000000000092','Gate wrong pilot',true,false,now());
insert into public.tracker_pilots(pilot_id,state) values ('00000000-0000-0000-0000-000000000091','active'),('00000000-0000-0000-0000-000000000092','active');
insert into public.aircraft_state(reg,type,location) values('F-GATE','B38M','ZYGA');
insert into public.aircraft_bookings(reg,user_id,pseudo,taken_at,until,kind) values ('F-GATE','00000000-0000-0000-0000-000000000091','Gate test pilot',now(),now()+interval '2 hours','vol');
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000091',false);
do $$begin
 if not public.lat_parking_gate_invalidate('F-GATE') then raise exception 'first tracking must mark gate unknown';end if;
 if exists(select from public.lat_parking_gate_read('F-GATE')) then raise exception 'tombstone exposed as gate';end if;
end $$;
select public.finish_flight('F-GATE','LAT9909','ZYGA','ZYGB',65,-125,true);
select set_config('fixture.gatelog',(select id::text from public.aircraft_log where reg='F-GATE' and kind='vol'),false);
do $$begin
 if exists(select from public.lat_parking_gate_read('F-GATE')) then raise exception 'gate fabricated';end if;
 if public.lat_parking_gate_record('F-GATE',current_setting('fixture.gatelog')::bigint,'ZYGA','A12',now()) then raise exception 'wrong airport accepted';end if;
 if public.lat_parking_gate_record('F-GATE',current_setting('fixture.gatelog')::bigint,'ZYGB','<bad>',now()) then raise exception 'bad label accepted';end if;
 if public.lat_parking_gate_record('F-GATE',current_setting('fixture.gatelog')::bigint,'ZYGB','A12',now()-interval '10 minutes') then raise exception 'stale observation accepted';end if;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000092',false);
do $$begin
 if public.lat_parking_gate_record('F-GATE',current_setting('fixture.gatelog')::bigint,'ZYGB','A12',now()) then raise exception 'admin observer accepted';end if;
 if public.lat_parking_gate_invalidate('F-GATE') then raise exception 'other owner invalidated';end if;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000091',false);
do $$begin
 if not public.lat_parking_gate_record('F-GATE',current_setting('fixture.gatelog')::bigint,'ZYGB','A12',now()) then raise exception 'own correct log rejected';end if;
 if public.lat_parking_gate_record('F-GATE',current_setting('fixture.gatelog')::bigint,'ZYGB','A13',now()) then raise exception 'same log overwrite accepted';end if;
 if (select label from public.lat_parking_gate_read('F-GATE')) is distinct from 'A12' then raise exception 'gate not read';end if;
end $$;
reset role;
insert into public.lat_discord_airborne(departure_date,flight_number,dep_at,reg,pilot_id,seen_at)
 values(current_date,'LAT9910',now(),'F-GATE','00000000-0000-0000-0000-000000000091',now());
set role authenticated;
do $$begin
 if exists(select from public.lat_parking_gate_read('F-GATE')) then raise exception 'in-air gate reported';end if;
end $$;
reset role;
delete from public.lat_discord_airborne where reg='F-GATE';
set role authenticated;
do $$begin
 if not public.lat_parking_gate_invalidate('F-GATE') then raise exception 'own tracking invalidation failed';end if;
 if exists(select from public.lat_parking_gate_read('F-GATE')) then raise exception 'invalidated gate reported';end if;
end $$;
select public.finish_flight('F-GATE','LAT9910','ZYGB','ZYGA',60,-145,true);
select set_config('fixture.gatelog2',(select id::text from public.aircraft_log where reg='F-GATE' and kind='vol' order by id desc limit 1),false);
do $$begin
 if exists(select from public.lat_parking_gate_read('F-GATE')) then raise exception 'old gate at next arrival';end if;
 if public.lat_parking_gate_record('F-GATE',current_setting('fixture.gatelog')::bigint,'ZYGB','A12',now()) then raise exception 'old flight accepted';end if;
 if not public.lat_parking_gate_record('F-GATE',current_setting('fixture.gatelog2')::bigint,'ZYGA','Gate 5',now()) then raise exception 'new actual arrival rejected';end if;
 if (select label from public.lat_parking_gate_read('F-GATE')) is distinct from 'Gate 5' then raise exception 'arrival gate not updated';end if;
end $$;
reset role;
update public.aircraft_state set location='ZYGC',updated_at=now() where reg='F-GATE';
set role authenticated;
do $$begin
 if exists(select from public.lat_parking_gate_read('F-GATE')) then raise exception 'moved aircraft gate retained';end if;
 if has_table_privilege('authenticated','public.lat_parking_gates','SELECT') then raise exception 'direct gate access';end if;
end $$;
reset role;
select 'parking gates verified' result;
