\set ON_ERROR_STOP on
\ir own-assignment-cancel-postgres.sql
-- This table is optional in the legacy isolated stack; exercise real journal guard.
create table if not exists public.company_flight_log(id bigserial primary key,flight_number text,dep text,arr text,flown_at timestamptz);
\ir ../supabase/programme-replan.sql
\ir ../supabase/programme-replan.sql
-- LAT9788/F-CANC has two historical pilot refusals, no active reservation.
insert into public.lat_late_dispatches(departure_date,flight_number,pilot_id,original_dep_utc)
 select departure_date,flight_number,'00000000-0000-0000-0000-000000000006',to_char(dep_at at time zone 'UTC','HH24:MI') from public.lat_auto_occurrences where flight_number='LAT9788';
select set_config('fixture.replan_aircraft',(select md5(to_jsonb(s)::text) from public.aircraft_state s where reg='F-CANC'),false);
select set_config('fixture.replan_assignments',(select md5(string_agg(to_jsonb(x)::text,E'\n' order by flight_number,departure_date)) from public.lat_assignments x),false);
select set_config('fixture.replan_others',(select md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by flight_number,departure_date),'')) from public.lat_auto_occurrences x where flight_number<>'LAT9788'),false);
-- Ordinary pilot must not read or cancel the programme.
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000006',false);
do $$begin
 begin perform public.lat_replan_read();raise exception 'pilot read accepted';exception when insufficient_privilege then null;end;
 begin perform public.lat_replan_cancel('{}',true);raise exception 'pilot replan accepted';exception when insufficient_privilege then null;end;
end $$;
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
do $$declare row jsonb;begin
 select value into row from jsonb_array_elements(public.lat_replan_read()->'rows') where value->>'flight'='LAT9788';
 if row is null or row->>'status'<>'FUTUR' then raise exception 'future cancellation missing %',row;end if;
 perform set_config('fixture.replan_row',row::text,false);
 begin perform public.lat_replan_cancel(row,false);raise exception 'unattested cancellation accepted';exception when invalid_parameter_value then null;end;
end $$;
reset role;
-- Changed booking must invalidate the submitted snapshot. Do not remove lease.
insert into public.aircraft_bookings(reg,user_id,pseudo,taken_at,until,kind)
 values('F-CANC','00000000-0000-0000-0000-000000000007','Fixture',now(),now()+interval '2 hours','vol');
set role authenticated;
do $$declare r jsonb;begin
 if public.lat_replan_cancel(current_setting('fixture.replan_row')::jsonb,true)->>'status'<>'changed' then raise exception 'stale booking snapshot accepted';end if;
 select value into r from jsonb_array_elements(public.lat_replan_read()->'rows') where value->>'flight'='LAT9788';
 if r->>'status'<>'RESERVATION_ACTIVE' or public.lat_replan_cancel(r,true)->>'status'<>'blocked' then raise exception 'active booking ignored';end if;
end $$;
reset role;
delete from public.aircraft_bookings where reg='F-CANC';
-- Actual report even if hangar log hasn't been synchronized must block.
insert into public.company_flight_log(flight_number,dep,arr,flown_at)
 select flight_number,departure,arrival,occupied_from from public.lat_auto_occurrences where flight_number='LAT9788';
set role authenticated;
do $$declare r jsonb;begin
 select value into r from jsonb_array_elements(public.lat_replan_read()->'rows') where value->>'flight'='LAT9788';
 if r->>'status'<>'VOL_CONSIGNE' or public.lat_replan_cancel(r,true)->>'status'<>'blocked' then raise exception 'company flight log ignored';end if;
end $$;
reset role;
delete from public.company_flight_log where flight_number='LAT9788'; -- artificial fixture only
-- Future schedule belongs to a released pilot; archive it transactionally.
set role authenticated;
do $$declare r jsonb;begin
 select value into r from jsonb_array_elements(public.lat_replan_read()->'rows') where value->>'flight'='LAT9788';
 if public.lat_replan_cancel(r,true)->>'status'<>'cancelled' then raise exception 'future cancellation failed';end if;
 if public.lat_replan_cancel(r,true)->>'status'<>'not_confirmed' then raise exception 'duplicate cancellation';end if;
 if not exists(select 1 from jsonb_array_elements(public.lat_replan_read()->'history') x where x->>'flight'='LAT9788') then raise exception 'audit missing';end if;
end $$;
reset role;
do $$begin
 if exists(select 1 from public.lat_auto_occurrences where flight_number='LAT9788') or exists(select 1 from public.lat_late_dispatches where flight_number='LAT9788')
 or not exists(select 1 from public.lat_programme_cancellations where flight_number='LAT9788' and departure_date=current_setting('fixture.cancel_day')::date and occurrence->>'reg'='F-CANC' and assignment->>'state'='released' and dispatch->>'flight_number'='LAT9788' and reason='future')
 or not (select public.lat_late_aircraft_idle(s) from public.aircraft_state s where reg='F-CANC')
 or (select md5(to_jsonb(s)::text) from public.aircraft_state s where reg='F-CANC')<>current_setting('fixture.replan_aircraft')
 or (select md5(string_agg(to_jsonb(x)::text,E'\n' order by flight_number,departure_date)) from public.lat_assignments x)<>current_setting('fixture.replan_assignments')
 or (select md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by flight_number,departure_date),'')) from public.lat_auto_occurrences x)<>current_setting('fixture.replan_others')
 then raise exception 'cancellation did not preserve aircraft, assignments, dispatch audit and other programme';end if;
 if exists(select 1 from public.lat_auto_days d where d.departure_date=current_setting('fixture.cancel_day')::date and d.selected_count<>(select count(*) from public.lat_auto_occurrences o where o.departure_date=d.departure_date)) then raise exception 'programme count wrong';end if;
end $$;
-- Invoke new ranked candidate query after migration. Archive prevents re-offer.
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000006',false);
do $$declare t timestamptz:=date_trunc('minute',now()+interval '50 minutes');r jsonb;begin
 -- A cancellation excludes only its archived UTC date, never another
 -- recurrence of the same catalogue flight. The RPC only previews today.
 if (t at time zone 'UTC')::date=(now() at time zone 'UTC')::date and (t at time zone 'UTC')::date=current_setting('fixture.cancel_day')::date then
   r:=public.lat_late_preview('ZZCA',t);
   if exists(select 1 from jsonb_array_elements(r->'rows') x where x->>'flight'='LAT9788') then raise exception 'cancelled occurrence reoffered';end if;
 end if;
end $$;
reset role;
-- Old invalid programme with no assignment/booking. No completed flight or position is fabricated.
insert into public.aircraft_state(reg,type,location,condition,updated_at) values('F-OLDP','B77W','ZZCA',100,now()-interval '4 hours');
select set_config('fixture.old_dep',date_trunc('minute',now()-interval '2 hours')::text,false);
select set_config('fixture.old_day',((current_setting('fixture.old_dep')::timestamptz at time zone 'UTC')::date)::text,false);
insert into public.lat_auto_days(departure_date,selected_count,source_count,ready_aircraft,settings_snapshot) values(current_setting('fixture.old_day')::date,0,1,1,'{}') on conflict do nothing;
insert into public.lat_auto_occurrences(departure_date,flight_number,departure,arrival,dep_at,arr_at,occupied_from,occupied_until,aircraft_type,source_type,source_at,rule_at,reg,initial_location,initial_state_at,block_min,turn_min,rotation_order)
 select current_setting('fixture.old_day')::date,'LAT9799','ZZCA','ZZCB',dep,dep+interval '4 hours',dep-interval '45 minutes',dep+interval '6 hours','B77W','B77W',now()-interval '1 day',now()-interval '1 day','F-OLDP','ZZCA',now()-interval '4 hours',240,120,1
 from (select current_setting('fixture.old_dep')::timestamptz dep)t;
update public.lat_auto_days set selected_count=(select count(*) from public.lat_auto_occurrences o where o.departure_date=current_setting('fixture.old_day')::date),source_count=greatest(source_count,(select count(*) from public.lat_auto_occurrences o where o.departure_date=current_setting('fixture.old_day')::date)) where departure_date=current_setting('fixture.old_day')::date;
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
do $$declare r jsonb;begin
 select value into r from jsonb_array_elements(public.lat_replan_read()->'rows') where value->>'flight'='LAT9799';
 if r->>'status'<>'ANCIEN_PROGRAMME_INVALIDE' then raise exception 'invalid old occurrence not identified %',r;end if;
 if public.lat_replan_cancel(r,true)->>'status'<>'cancelled' then raise exception 'old cancellation failed';end if;
end $$;
reset role;
do $$begin
 if not exists(select 1 from public.lat_programme_cancellations where flight_number='LAT9799' and reason='unflown')
 or not (select public.lat_late_aircraft_idle(s) from public.aircraft_state s where reg='F-OLDP')
 or (select location from public.aircraft_state where reg='F-OLDP')<>'ZZCA'
 then raise exception 'old invalid occurrence not released safely';end if;
end $$;
select 'PASS official replan role and lease guards, observed log, exact archived future and invalid old occurrence, no other mutation' result;
