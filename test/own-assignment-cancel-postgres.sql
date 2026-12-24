\set ON_ERROR_STOP on
-- Isolated full production-like migration stack, then exact cancellation fixture.
\ir late-service-forecast-postgres.sql
\ir ../supabase/own-assignment-cancel.sql
\ir ../supabase/own-assignment-cancel.sql
insert into auth.users values ('00000000-0000-0000-0000-000000000006'),('00000000-0000-0000-0000-000000000007');
insert into public.pilots(id,pseudo,is_admin,banned,created_at) values
 ('00000000-0000-0000-0000-000000000006','Cancel fixture A',false,false,now()),
 ('00000000-0000-0000-0000-000000000007','Cancel fixture B',false,false,now());
insert into public.tracker_pilots(pilot_id,state) values ('00000000-0000-0000-0000-000000000006','active'),('00000000-0000-0000-0000-000000000007','active');
insert into public.aircraft_state(reg,type,location,condition,updated_at) values('F-CANC','A320','ZZCA',100,now());
-- Prefer a future occurrence on today's UTC date whenever a same-day
-- dispatch/restore window is still possible. The previous +3h fixture crossed
-- midnight at evening CI runs, while assertions queried a different date.
select set_config('fixture.cancel_dep',date_trunc('minute',case
 when ((now()+interval '2 hours') at time zone 'UTC')::date=(now() at time zone 'UTC')::date then now()+interval '2 hours'
 when ((now()+interval '70 minutes') at time zone 'UTC')::date=(now() at time zone 'UTC')::date then now()+interval '70 minutes'
 when ((now()+interval '55 minutes') at time zone 'UTC')::date=(now() at time zone 'UTC')::date then now()+interval '55 minutes'
 else now()+interval '3 hours' end)::text,false);
select set_config('fixture.cancel_day',((current_setting('fixture.cancel_dep')::timestamptz at time zone 'UTC')::date)::text,false);
insert into public.company_flights(number,dep_airport,arr_airport,dep_utc,block_min,aircraft_type,days) values
 ('LAT9788','ZZCA','ZZCB',to_char(current_setting('fixture.cancel_dep')::timestamptz at time zone 'UTC','HH24:MI'),60,'A320',array[1,2,3,4,5,6,7]::smallint[]);
insert into public.lat_auto_route_rules(departure,arrival,aircraft_type,block_min,turn_min,active) values('ZZCA','ZZCB','A320',60,45,true);
insert into public.lat_auto_days(departure_date,selected_count,source_count,ready_aircraft,settings_snapshot) values(current_setting('fixture.cancel_day')::date,0,1,1,'{}') on conflict do nothing;
insert into public.lat_auto_occurrences(departure_date,flight_number,departure,arrival,dep_at,arr_at,occupied_from,occupied_until,aircraft_type,source_type,source_at,rule_at,reg,initial_location,initial_state_at,block_min,turn_min,rotation_order)
 select current_setting('fixture.cancel_day')::date,f.number,f.dep_airport,f.arr_airport,t.dep,t.dep+interval '1 hour',t.dep-interval '45 minutes',t.dep+interval '1 hour 45 minutes',f.aircraft_type,f.aircraft_type,f.updated_at,r.updated_at,s.reg,s.location,s.updated_at,60,45,1
 from public.company_flights f cross join public.lat_auto_route_rules r cross join public.aircraft_state s cross join lateral (select current_setting('fixture.cancel_dep')::timestamptz dep)t
 where f.number='LAT9788' and r.departure='ZZCA' and r.arrival='ZZCB' and r.aircraft_type='A320' and s.reg='F-CANC';
update public.lat_auto_days set selected_count=selected_count+1,source_count=greatest(source_count,selected_count+1) where departure_date=current_setting('fixture.cancel_day')::date;
insert into public.lat_assign_qualifications(pilot_id,aircraft_type,active,validated_by)
 values('00000000-0000-0000-0000-000000000006','A320',true,'00000000-0000-0000-0000-000000000001'),
 ('00000000-0000-0000-0000-000000000007','A320',true,'00000000-0000-0000-0000-000000000001');
insert into public.lat_assign_availability(pilot_id,departure,starts_at,ends_at,active)
 select id,'ZZCA',now(),now()+interval '8 hours',true from public.pilots where id in('00000000-0000-0000-0000-000000000006','00000000-0000-0000-0000-000000000007');
insert into public.lat_assignments(flight_number,departure_date,departure,arrival,aircraft_type,dep_at,arr_at,occupied_from,occupied_until,reg,pilot_id,availability_id,state_at,programme_at,qualification_at,state,assigned_by)
 select o.flight_number,o.departure_date,o.departure,o.arrival,o.aircraft_type,o.dep_at,o.arr_at,o.occupied_from,o.occupied_until,o.reg,v.pilot_id,v.id,o.initial_state_at,d.generated_at,q.validated_at,'planned','00000000-0000-0000-0000-000000000001'
 from public.lat_auto_occurrences o join public.lat_auto_days d using(departure_date) join public.lat_assign_qualifications q on q.pilot_id='00000000-0000-0000-0000-000000000006' and q.aircraft_type=o.aircraft_type join public.lat_assign_availability v on v.pilot_id=q.pilot_id where o.flight_number='LAT9788';
select set_config('fixture.cancel_fingerprint',(select md5(to_jsonb(x)::text) from public.lat_auto_occurrences x where flight_number='LAT9788'),false);
select set_config('fixture.cancel_availability',(select md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by id),'')) from public.lat_assign_availability x),false);
-- Unprivileged caller/foreign pilot cannot touch the assignment.
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000007',false);
do $$declare dep timestamptz:=current_setting('fixture.cancel_dep')::timestamptz;d date:=current_setting('fixture.cancel_day')::date;begin
 if public.lat_assign_release_own('LAT9788',d,'F-CANC',dep,dep+interval '1 hour','ZZCA','ZZCB','A320')->>'status'<>'not_confirmed' then raise exception 'foreign release';end if;
 begin perform count(*) from public.lat_assignment_declines;raise exception 'private decline read allowed';exception when insufficient_privilege then null;end;
end $$;
reset role;
-- Simulate exact own booking, stale lease and observed completed aircraft log.
insert into public.aircraft_bookings(reg,user_id,pseudo,taken_at,until,kind)
 select 'F-CANC',a.pilot_id,'Cancel fixture',now(),a.arr_at+interval '2 hours','vol' from public.lat_assignments a where flight_number='LAT9788';
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000006',false);
do $$declare dep timestamptz:=current_setting('fixture.cancel_dep')::timestamptz;d date:=current_setting('fixture.cancel_day')::date;begin
 if public.lat_assign_release_own('LAT9788',d,'F-CANC',dep,dep+interval '1 hour','ZZCA','ZZCB','A320')->>'status'<>'booking_conflict' then raise exception 'unproven booking removed';end if;
 if public.lat_assign_release_own('LAT9788',d,'F-CANC',dep,dep+interval '1 hour','ZZCA','ZZCB','A320',dep+interval '4 hours')->>'status'<>'booking_conflict' then raise exception 'stale lease removed';end if;
 if public.lat_assign_release_own('LAT9788',d,'F-CANC',dep,dep+interval '2 hours','ZZCA','ZZCB','A320',dep+interval '3 hours')->>'status'<>'not_confirmed' then raise exception 'changed occurrence removed';end if;
end $$;
reset role;
insert into public.aircraft_log(reg,kind,user_id,pilot,callsign,dep,arr,minutes) values('F-CANC','vol','00000000-0000-0000-0000-000000000006','Fixture','LAT9788','ZZCA','ZZCB',60);
set role authenticated;
do $$declare dep timestamptz:=current_setting('fixture.cancel_dep')::timestamptz;d date:=current_setting('fixture.cancel_day')::date;begin
 if public.lat_assign_release_own('LAT9788',d,'F-CANC',dep,dep+interval '1 hour','ZZCA','ZZCB','A320',dep+interval '3 hours')->>'status'<>'observed' then raise exception 'observed log ignored';end if;
end $$;
reset role;
delete from public.aircraft_log where reg='F-CANC' and callsign='LAT9788'; -- isolated artificial log only
set role authenticated;
do $$declare dep timestamptz:=current_setting('fixture.cancel_dep')::timestamptz;d date:=current_setting('fixture.cancel_day')::date;r jsonb;begin
 r:=public.lat_assign_release_own('LAT9788',d,'F-CANC',dep,dep+interval '1 hour','ZZCA','ZZCB','A320',dep+interval '3 hours');
 if r->>'status'<>'released' or r->>'booking_released'<>'true' then raise exception 'exact release failed %',r;end if;
 if public.lat_assign_release_own('LAT9788',d,'F-CANC',dep,dep+interval '1 hour','ZZCA','ZZCB','A320')->>'status'<>'already_released' then raise exception 'retry not idempotent';end if;
 if not exists(select 1 from jsonb_array_elements(public.lat_assign_portal()->'assignments') a where a->>'flight'='LAT9788' and a->>'state'='released') then raise exception 'own portal stale';end if;
end $$;
reset role;
do $$begin
 if exists(select 1 from public.aircraft_bookings where reg='F-CANC') or (select state from public.lat_assignments where flight_number='LAT9788')<>'released' or (select location from public.aircraft_state where reg='F-CANC')<>'ZZCA'
 or (select md5(to_jsonb(x)::text) from public.lat_auto_occurrences x where flight_number='LAT9788')<>current_setting('fixture.cancel_fingerprint')
 or (select md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by id),'')) from public.lat_assign_availability x)<>current_setting('fixture.cancel_availability')
 then raise exception 'cancellation touched programme, hangar, or availability';end if;
 begin update public.lat_assignments set state='planned' where flight_number='LAT9788';raise exception 'same pilot reassignment accepted';exception when check_violation then null;end;
end $$;
-- Direction can allocate the existing flight to a different qualified, available pilot.
select set_config('fixture.cancel_matricule_a',public.lat_assign_matricule('00000000-0000-0000-0000-000000000006'),false);
select set_config('fixture.cancel_matricule_b',public.lat_assign_matricule('00000000-0000-0000-0000-000000000007'),false);
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
do $$declare p jsonb:=public.lat_assign_preview(current_setting('fixture.cancel_day')::date);begin
 if exists(select 1 from jsonb_array_elements(p->'rows') x where x->>'flight'='LAT9788' and x->>'pilot'=current_setting('fixture.cancel_matricule_a')) then raise exception 'cancelled pilot reappeared in auto preview';end if;
 if not exists(select 1 from jsonb_array_elements(p->'rows') x where x->>'flight'='LAT9788' and x->>'status'='candidate' and x->>'pilot'=current_setting('fixture.cancel_matricule_b')) then raise exception 'other qualified pilot not eligible %',p;end if;
end $$;
reset role;
update public.lat_assignments a set pilot_id=v.pilot_id,availability_id=v.id,qualification_at=q.validated_at,state='planned',released_at=null,assigned_at=now()
 from public.lat_assign_availability v join public.lat_assign_qualifications q on q.pilot_id=v.pilot_id and q.aircraft_type='A320' where a.flight_number='LAT9788' and v.pilot_id='00000000-0000-0000-0000-000000000007';
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000007',false);
do $$declare dep timestamptz:=current_setting('fixture.cancel_dep')::timestamptz;d date:=current_setting('fixture.cancel_day')::date;r jsonb;begin
 r:=public.lat_assign_release_own('LAT9788',d,'F-CANC',dep,dep+interval '1 hour','ZZCA','ZZCB','A320');
 if r->>'status'<>'released' or r->>'booking_released'<>'false' then raise exception 'unreserved release failed %',r;end if;
end $$;
reset role;
do $$begin
 if (select count(*) from public.lat_assignment_declines where flight_number='LAT9788')<>2 then raise exception 'refusal history lost';end if;
end $$;
select 'PASS own cancellation, no foreign access, exact booking, observation guard, idempotency, same pilot prevention, reallocation and unreserved cancellation' result;
