\set ON_ERROR_STOP on
\ir flight-cancellation-postgres.sql
do $$declare t record; fp jsonb; result jsonb:='{}';begin
 for t in select format('%I.%I',n.nspname,c.relname) fq from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in('r','p') order by c.oid loop
  execute format('select jsonb_build_array(count(*),md5(coalesce(string_agg(md5(to_jsonb(x)::text),'''' order by md5(to_jsonb(x)::text)),''''))) from %s x',t.fq) into fp;
  result:=result||jsonb_build_object(t.fq,fp);
 end loop;perform set_config('fixture.lat201_before',result::text,false);
end $$;
\ir ../supabase/test2012-direction-recovery.sql
\ir ../supabase/test2012-direction-recovery.sql
do $$declare t record; fp jsonb; result jsonb:='{}';begin
 for t in select format('%I.%I',n.nspname,c.relname) fq from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in('r','p') and c.relname not in ('lat_interrupted_reconciliations','lat_empty_day_rebuilds') order by c.oid loop
  execute format('select jsonb_build_array(count(*),md5(coalesce(string_agg(md5(to_jsonb(x)::text),'''' order by md5(to_jsonb(x)::text)),''''))) from %s x',t.fq) into fp;
  result:=result||jsonb_build_object(t.fq,fp);
 end loop;if result is distinct from current_setting('fixture.lat201_before')::jsonb then raise exception 'Installation altered previous data';end if;
end $$;
insert into auth.users values ('00000000-0000-0000-0000-000000000811');
insert into public.pilots(id,pseudo,is_admin,banned,created_at) values ('00000000-0000-0000-0000-000000000811','Interrupted fixture',false,false,now());
insert into public.tracker_pilots(pilot_id,state) values ('00000000-0000-0000-0000-000000000811','active');
insert into public.aircraft_state(reg,type,location,condition,minutes,cycles) values('F-INTR','B38M','LFPG',91,120,2);
select set_config('fixture.interrupt_day',(current_date-1)::text,false);
insert into public.lat_auto_days(departure_date,selected_count,source_count,ready_aircraft,settings_snapshot) values(current_date-1,0,1,1,'{}') on conflict do nothing;
insert into public.lat_assign_availability(pilot_id,departure,starts_at,ends_at,active)
 values('00000000-0000-0000-0000-000000000811','LFPG',(current_date-1)::timestamp at time zone 'UTC',((current_date-1)::timestamp at time zone 'UTC')+interval '8 hours',true);
insert into public.lat_auto_occurrences(departure_date,flight_number,departure,arrival,dep_at,arr_at,occupied_from,occupied_until,aircraft_type,source_type,source_at,rule_at,reg,initial_location,initial_state_at,block_min,turn_min,rotation_order)
 select current_date-1,'LAT9911','LFPG','ENGM',d,d+interval '2 hours',d-interval '45 minutes',d+interval '2 hours 45 minutes','B38M','B38M',now(),now(),'F-INTR','LFPG',now(),120,45,1 from (select ((current_date-1)::timestamp at time zone 'UTC')+interval '2 hours' d)x;
alter table public.lat_assignments disable trigger lat_auto_assignment_guard;
insert into public.lat_assignments(flight_number,departure_date,departure,arrival,aircraft_type,dep_at,arr_at,occupied_from,occupied_until,reg,pilot_id,availability_id,state_at,programme_at,qualification_at,state)
 select o.flight_number,o.departure_date,o.departure,o.arrival,o.aircraft_type,o.dep_at,o.arr_at,o.occupied_from,o.occupied_until,o.reg,v.pilot_id,v.id,now(),now(),now(),'planned'
 from public.lat_auto_occurrences o join public.lat_assign_availability v on v.pilot_id='00000000-0000-0000-0000-000000000811' where o.flight_number='LAT9911';
alter table public.lat_assignments enable trigger lat_auto_assignment_guard;
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000811',false);
do $$begin
 begin perform public.lat_interruption_read('F-INTR');raise exception 'ordinary pilot read';exception when insufficient_privilege then null;end;
 begin perform public.lat_interruption_confirm('{}','LFPG','METEO',true);raise exception 'ordinary pilot wrote';exception when insufficient_privilege then null;end;
end $$;
reset role;
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
do $$declare q jsonb;begin
 q:=public.lat_interruption_read('F-INTR')->'rows'->0;
 if q->>'status' is distinct from 'eligible' then raise exception 'expected eligible %',q;end if;
 perform set_config('fixture.interrupt_quote',q::text,false);
 begin perform public.lat_interruption_confirm(q,'LFPG','METEO',false);raise exception 'No attestation accepted';exception when invalid_parameter_value then null;end;
 begin perform public.lat_interruption_confirm(q,'KJFK','METEO',true);raise exception 'Unrelated airport accepted';exception when invalid_parameter_value then null;end;
end $$;
reset role;
insert into public.lat_discord_airborne(departure_date,flight_number,dep_at,reg,pilot_id,seen_at)
 select departure_date,flight_number,dep_at,reg,pilot_id,now() from public.lat_assignments where flight_number='LAT9911';
set role authenticated;
do $$declare q jsonb;begin
 q:=public.lat_interruption_read('F-INTR')->'rows'->0;
 if q->>'status' is distinct from 'PRESENCE_A_VERIFIER' then raise exception 'presence not blocked %',q;end if;
 if public.lat_interruption_confirm(current_setting('fixture.interrupt_quote')::jsonb,'LFPG','METEO',true)->>'status'<>'changed' then raise exception 'stale preview accepted';end if;
end $$;
reset role;
delete from public.lat_discord_airborne where reg='F-INTR';
insert into public.aircraft_bookings(reg,user_id,pseudo,taken_at,until,kind) values ('F-INTR','00000000-0000-0000-0000-000000000811','Fixture',now(),now()+interval '1 hour','vol');
set role authenticated;
do $$begin
 if public.lat_interruption_read('F-INTR')->'rows'->0->>'status' is distinct from 'RESERVATION_A_VERIFIER' then raise exception 'booking not blocked';end if;
 if public.lat_interruption_confirm(current_setting('fixture.interrupt_quote')::jsonb,'LFPG','METEO',true)->>'status'<>'changed' then raise exception 'stale booking preview accepted';end if;
end $$;
reset role;
delete from public.aircraft_bookings where reg='F-INTR';
set role authenticated;
do $$declare q jsonb;r jsonb;begin
 q:=public.lat_interruption_read('F-INTR')->'rows'->0;
 r:=public.lat_interruption_confirm(q,'LFPG','METEO',true);
 if r->>'status' is distinct from 'reconciled' or r->>'airport' is distinct from 'LFPG' then raise exception 'failed correction %',r;end if;
 if public.lat_interruption_confirm(q,'LFPG','METEO',true)->>'status'<>'changed' then raise exception 'duplicate confirmation';end if;
 if jsonb_array_length(public.lat_interruption_read('F-INTR')->'rows')<>0 then raise exception 'still offered';end if;
end $$;
reset role;
do $$declare r jsonb;begin
 if not exists(select 1 from public.lat_assignments where flight_number='LAT9911' and state='released') or
 exists(select 1 from public.lat_auto_occurrences where flight_number='LAT9911') or
 not exists(select 1 from public.lat_programme_cancellations where flight_number='LAT9911' and reason='interrupted') or
 not exists(select 1 from public.aircraft_state where reg='F-INTR' and location='LFPG' and condition=91 and minutes=120 and cycles=2) or
 exists(select 1 from public.aircraft_log where reg='F-INTR' and kind='vol') or
 (select count(*) from public.aircraft_log where reg='F-INTR' and kind='direction')<>1 then raise exception 'wrong operational effects';end if;
 r:=public.lat_flex_rest_for('00000000-0000-0000-0000-000000000811',current_date);
 if r->>'reason' is distinct from 'REPOS_APRES_INTERRUPTION' or (r->>'ready_at')::timestamptz<now()+interval '11 hours 55 minutes' then raise exception 'rest guard missing %',r;end if;
 begin
  update public.lat_assignments set state='planned' where flight_number='LAT9911';
  raise exception 'interrupted assignment reopened';
 exception when check_violation then null;end;
end $$;
\echo PASS Direction only, exact snapshot, reservations and presence guarded, no fake flight, archive and rest preserved.
