\set ON_ERROR_STOP on
\ir roster-flex-forecast-postgres.sql
\ir ../supabase/return-to-preview.sql
\ir ../supabase/return-to-preview.sql
select exists(select 1 from public.lat_assignments where flight_number='LAT9893' and reg='F-OPT' and state='planned') as fixture_ready \gset
\if :fixture_ready
select set_config('fixture.returnpreview',(select to_jsonb(x)::text from public.lat_assignments x where flight_number='LAT9893' and reg='F-OPT' and state='planned'),false);
select set_config('fixture.returnprog',(select count(*)::text from public.lat_auto_occurrences),false);
select set_config('fixture.returnavail',(select count(*)::text from public.lat_assign_availability),false);
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000078',false);
do $$declare a jsonb:=current_setting('fixture.returnpreview')::jsonb;r jsonb;begin
 r:=public.lat_service_return_to_preview(a->>'flight_number',(a->>'departure_date')::date,a->>'reg',(a->>'dep_at')::timestamptz,(a->>'arr_at')::timestamptz,a->>'departure',a->>'arrival',a->>'aircraft_type');
 if r->>'status'<>'not_confirmed' then raise exception 'Foreign assignment withdrawn %',r;end if;
end $$;
reset role;
insert into public.aircraft_bookings(reg,user_id,pseudo,taken_at,until,kind) values('F-OPT','00000000-0000-0000-0000-000000000079','Fixture',now(),now()+interval '3 hours','vol');
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000079',false);
do $$declare a jsonb:=current_setting('fixture.returnpreview')::jsonb;r jsonb;begin
 r:=public.lat_service_return_to_preview(a->>'flight_number',(a->>'departure_date')::date,a->>'reg',(a->>'dep_at')::timestamptz,(a->>'arr_at')::timestamptz,a->>'departure',a->>'arrival',a->>'aircraft_type');
 if r->>'status'<>'booking_conflict' then raise exception 'Booking wrongly released %',r;end if;
end $$;
reset role;
do $$begin if not exists(select 1 from public.aircraft_bookings where reg='F-OPT') or not exists(select 1 from public.lat_assignments where flight_number='LAT9893' and state='planned') then raise exception 'Booking guard modified data';end if;end$$;
delete from public.aircraft_bookings where reg='F-OPT';
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000079',false);
do $$declare a jsonb:=current_setting('fixture.returnpreview')::jsonb;r jsonb;begin
 r:=public.lat_service_return_to_preview(a->>'flight_number',(a->>'departure_date')::date,a->>'reg',(a->>'dep_at')::timestamptz,(a->>'arr_at')::timestamptz+interval '1 minute',a->>'departure',a->>'arrival',a->>'aircraft_type');
 if r->>'status'<>'not_confirmed' then raise exception 'Tampering accepted %',r;end if;
 r:=public.lat_service_return_to_preview(a->>'flight_number',(a->>'departure_date')::date,a->>'reg',(a->>'dep_at')::timestamptz,(a->>'arr_at')::timestamptz,a->>'departure',a->>'arrival',a->>'aircraft_type');
 if r->>'status'<>'released' or r->>'preview_eligible'<>'true' then raise exception 'Return to preview failed %',r;end if;
 if not exists(select 1 from jsonb_array_elements(public.lat_service_rotation_options()) x where x.value->'candidate'->>'flight'='LAT9893') then raise exception 'Returned flight unavailable in preview';end if;
end $$;
reset role;
do $$begin
 if exists(select 1 from public.lat_assignment_declines where flight_number='LAT9893' and pilot_id='00000000-0000-0000-0000-000000000079')
  or not exists(select 1 from public.lat_assignments where flight_number='LAT9893' and state='released')
  or (select count(*) from public.lat_assignment_decline_reconsiderations where flight_number='LAT9893' and previous_refusal->>'reason'='retour_previsionnel_sans_refus')<>1
  or exists(select 1 from public.aircraft_bookings where reg='F-OPT')
  or (select count(*) from public.lat_auto_occurrences)<>current_setting('fixture.returnprog')::int
  or (select count(*) from public.lat_assign_availability)<>current_setting('fixture.returnavail')::int then raise exception 'Unexpected data changes';end if;
end $$;
\else
\echo Timed same-day fixture not active; migration and permissions still tested.
\endif
set role anon;
do $$begin begin perform public.lat_service_return_to_preview('LAT9876',current_date,'F-OPT',now(),now()+interval '1 hour','LFPG','LFBO','A320');raise exception 'Anon release';exception when insufficient_privilege then null;end;end$$;
reset role;
\echo PASS return to forecast without refusing, exact ownership and booking protected.