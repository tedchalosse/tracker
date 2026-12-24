\set ON_ERROR_STOP on
-- Isolated PostgreSQL fixture only. Includes exact seasonal and continuation stack.
\ir catalogue-seasonal-postgres.sql
\ir ../supabase/late-service-forecast-preview.sql
\ir ../supabase/late-service-forecast-preview.sql

insert into auth.users values ('00000000-0000-0000-0000-000000000004'),('00000000-0000-0000-0000-000000000005');
insert into public.pilots(id,pseudo,is_admin,banned,created_at)
values ('00000000-0000-0000-0000-000000000004','Fixture rotation',false,false,now()),
('00000000-0000-0000-0000-000000000005','Fixture night',false,false,now());
insert into public.tracker_pilots(pilot_id,state) values ('00000000-0000-0000-0000-000000000004','active'),('00000000-0000-0000-0000-000000000005','active');
insert into public.aircraft_state(reg,type,location,condition,updated_at) values
 ('F-ROT','A320','ZZAA',95,now()),('F-NITE','A359','ZZAA',95,now()),('F-STALE-N','A359','ZZAA',95,now()-interval '25 hours');
insert into public.company_flights(number,dep_airport,arr_airport,dep_utc,block_min,aircraft_type,days) values
 ('LAT9700','ZZAA','ZZAB','09:00',20,'A320',array[1,2,3,4,5,6,7]::smallint[]),
 ('LAT9701','ZZAB','ZZAA','12:00',20,'A320',array[1,2,3,4,5,6,7]::smallint[]),
 ('LAT9702','ZZAA','ZZAC','15:00',20,'A320',array[1,2,3,4,5,6,7]::smallint[]),
 ('LAT9703','ZZAC','ZZAA','18:00',20,'A320',array[1,2,3,4,5,6,7]::smallint[]),
 ('LAT9704','ZZAB','ZZAD','15:00',20,'A320',array[1,2,3,4,5,6,7]::smallint[]),
 ('LAT9790','ZZAA','ZZAE','20:30',400,'A359',array[1,2,3,4,5,6,7]::smallint[]);
update public.company_flights set season=case when public.lat_catalogue_season((now() at time zone 'UTC')::date)='winter' then 'summer' else 'winter' end where number='LAT9704';

set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
select public.lat_assign_qualify('LAT004','A320',true),public.lat_assign_qualify('LAT005','A359',true);
select public.lat_auto_set_rule('ZZAA','ZZAB','A320',null,45,true);
select public.lat_auto_set_rule('ZZAB','ZZAA','A320',null,45,true);
select public.lat_auto_set_rule('ZZAA','ZZAC','A320',null,45,true);
select public.lat_auto_set_rule('ZZAC','ZZAA','A320',null,45,true);
select public.lat_auto_set_rule('ZZAB','ZZAD','A320',null,45,true);
select public.lat_auto_set_rule('ZZAA','ZZAE','A359',null,120,true);
reset role;

select ((now() at time zone 'UTC')::time < time '21:00') as run_same_day \gset
\if :run_same_day
insert into public.lat_assign_availability(pilot_id,departure,starts_at,ends_at,active)
 values('00000000-0000-0000-0000-000000000004','ZZAA',now(),now()+interval '8 hours',true);
select set_config('fixture.same_day_count',(select count(*)::text from public.lat_assignments),false);
select set_config('fixture.same_day_occ',(select count(*)::text from public.lat_auto_occurrences),false);
select set_config('fixture.same_day_book',(select count(*)::text from public.aircraft_bookings),false);
select set_config('fixture.same_day_avail',(select count(*)::text from public.lat_assign_availability),false);
select set_config('fixture.same_day_plane',(select location from public.aircraft_state where reg='F-ROT'),false);
select set_config('fixture.same_day_after',date_trunc('minute',now()+interval '50 minutes')::text,false);
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000004',false);
do $$declare a timestamptz:=current_setting('fixture.same_day_after')::timestamptz; p jsonb; original jsonb; i bigint; legs jsonb; e jsonb; last_leg jsonb;begin
 original:=public.lat_late_preview('ZZAA',a);
 p:=public.lat_late_service_preview('ZZAA',a);
 if p->'rows' is distinct from original->'rows' then raise exception 'Changed first eligibility';end if;
 if p->'night_offer'<>'null'::jsonb then raise exception 'Unqualified night offer';end if;
 select value,ordinality-1 into e,i from jsonb_array_elements(p->'rows') with ordinality where value->>'flight'='LAT9700';
 if e is null then raise exception 'Missing first flight %',p;end if;
 select value->'legs' into legs from jsonb_array_elements(p->'rotation_previews') where (value->>'first_index')::bigint=i;
 if not exists(select 1 from jsonb_array_elements(legs) l where l->>'flight'='LAT9701') then raise exception 'Missing actual feasible return %',p;end if;
 if exists(select 1 from jsonb_array_elements(legs) l where l->>'flight'='LAT9704' or l->>'status'<>'forecast' or l->>'reg'<>'F-ROT' or l->>'type'<>'A320') then raise exception 'Offseason or wrong aircraft';end if;
 last_leg:=e;
 for e in select value from jsonb_array_elements(legs) loop
  if e->>'departure'<>last_leg->>'arrival' or (e->>'dep_at')::timestamptz<(last_leg->>'occupied_until')::timestamptz+interval '45 minutes' then raise exception 'Unsafe location or preparation';end if;
  last_leg:=e;
 end loop;
 perform set_config('fixture.same_day_first',(p->'rows'->i::int)::text,false);
 perform set_config('fixture.same_day_projected',(legs->0)::text,false);
end $$;
reset role;
do $$begin
 if (select count(*) from public.lat_assignments)<>current_setting('fixture.same_day_count')::int
 or (select count(*) from public.lat_auto_occurrences)<>current_setting('fixture.same_day_occ')::int
 or (select count(*) from public.aircraft_bookings)<>current_setting('fixture.same_day_book')::int
 or (select count(*) from public.lat_assign_availability)<>current_setting('fixture.same_day_avail')::int
 or (select location from public.aircraft_state where reg='F-ROT')<>current_setting('fixture.same_day_plane') then raise exception 'Preview mutated records';end if;
end $$;
set role authenticated;
do $$declare a timestamptz:=current_setting('fixture.same_day_after')::timestamptz;begin
 begin perform public.lat_late_confirm('ZZAA',a,current_setting('fixture.same_day_projected')::jsonb);raise exception 'Projected sector confirmed before real arrival';exception when serialization_failure then null;end;
 if public.lat_late_confirm('ZZAA',a,current_setting('fixture.same_day_first')::jsonb)->>'status'<>'official' then raise exception 'Exact first confirmation failed';end if;
end $$;
reset role;
do $$begin
 if (select count(*) from public.lat_assignments)<>current_setting('fixture.same_day_count')::int+1
 or (select count(*) from public.lat_auto_occurrences)<>current_setting('fixture.same_day_occ')::int+1
 or (select count(*) from public.aircraft_bookings)<>current_setting('fixture.same_day_book')::int
 or exists(select 1 from public.lat_auto_occurrences where flight_number in('LAT9701','LAT9702','LAT9703','LAT9704'))
 then raise exception 'Unexpected projected assignment or booking';end if;
end $$;
select 'PASS full same-day forecast, same-plane chain, seasonal exclusion, no mutation and only first-sector confirmation' as result;
\else
select 'Skipped multi-leg UTC fixture after 21:00' as result;
\endif

select ((now() at time zone 'UTC')::time < time '22:40') as run_night \gset
\if :run_night
select set_config('fixture.night_after',date_trunc('minute',now()+interval '50 minutes')::text,false);
select set_config('fixture.night_count',(select count(*)::text from public.lat_assign_availability where pilot_id='00000000-0000-0000-0000-000000000005'),false);
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000005',false);
do $$declare p jsonb; n jsonb; a timestamptz:=current_setting('fixture.night_after')::timestamptz;begin
 p:=public.lat_late_service_preview('ZZAA',a);n:=p->'night_offer';
 if p->>'reason'<>'NO_VOLUNTARY_WINDOW' or jsonb_array_length(p->'rows')<>0 or n->>'flight'<>'LAT9790' or n->>'reg'<>'F-NITE' or n->>'type'<>'A359' or n->>'status'<>'invitation' then raise exception 'Night invitation missing/unsafe %',p;end if;
 if (n->>'dep_at')::timestamptz-(n->>'start')::timestamptz<>interval '45 minutes' or (n->>'end')::timestamptz-(n->>'start')::timestamptz>interval '16 hours' or (n->>'arr_at')::timestamptz-(n->>'dep_at')::timestamptz<>interval '400 minutes' then raise exception 'Night slot mismatch';end if;
 begin perform public.lat_late_confirm('ZZAA',a,n);raise exception 'Invitation confirmed without slot';exception when serialization_failure then null;end;
 perform set_config('fixture.night_offer',n::text,false);
end $$;
reset role;
do $$begin if (select count(*) from public.lat_assign_availability where pilot_id='00000000-0000-0000-0000-000000000005')<>current_setting('fixture.night_count')::int then raise exception 'Night invitation changed slot';end if;end $$;
-- Stale widebody cannot be suggested, even when a fresh but unqualified type exists.
update public.aircraft_state set updated_at=now()-interval '25 hours' where reg='F-NITE';
set role authenticated;
do $$begin if public.lat_late_service_preview('ZZAA',current_setting('fixture.night_after')::timestamptz)->'night_offer'<>'null'::jsonb then raise exception 'Stale aircraft night invitation';end if;end $$;
reset role;
update public.aircraft_state set updated_at=now() where reg='F-NITE';
set role authenticated;
do $$declare p jsonb;n jsonb:=current_setting('fixture.night_offer')::jsonb;a timestamptz:=current_setting('fixture.night_after')::timestamptz;begin
 if public.lat_roster_calendar(jsonb_build_array(jsonb_build_object('start',to_char((n->>'start')::timestamptz at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),'end',to_char((n->>'end')::timestamptz at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),'departure',n->>'departure')))<>1 then raise exception 'User-declared night slot failed';end if;
 p:=public.lat_late_service_preview('ZZAA',a);
 if not exists(select 1 from jsonb_array_elements(p->'rows') e where e->>'flight'='LAT9790' and e->>'reg'='F-NITE') or p->'night_offer'<>'null'::jsonb then raise exception 'Night declaration did not unlock actual candidate %',p;end if;
end $$;
reset role;
select 'PASS actual available widebody night invitation, non-mutating, stale rejection, explicit overnight declaration required' as result;
\else
select 'Skipped night UTC fixture after 22:40' as result;
\endif
