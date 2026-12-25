\set ON_ERROR_STOP on
\ir flexible-duty-postgres.sql
\ir ../supabase/service-reconsider.sql
\ir ../supabase/service-reconsider.sql
select ((now() at time zone 'UTC')::time < time '16:00') as run_reconsider \gset
\if :run_reconsider
-- Existing, genuinely assigned fixture LAT9876 from service-rotation-postgres.
-- Add two eligible catalogue turns AFTER the official pair. The planned
-- slots remain official; extension must be forecast only.
insert into public.company_flights(number,dep_airport,arr_airport,dep_utc,block_min,aircraft_type,days) values
 ('LAT9891','ZYBA','ZYBC','16:00',35,'B738',array[1,2,3,4,5,6,7]::smallint[]),('LAT9892','ZYBC','ZYBA','18:00',35,'B738',array[1,2,3,4,5,6,7]::smallint[]);
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
select public.lat_auto_set_rule('ZYBA','ZYBC','B738',null,45,true);
select public.lat_auto_set_rule('ZYBC','ZYBA','B738',null,45,true);
reset role;
update public.lat_assign_availability set ends_at=starts_at+interval '12 hours' where pilot_id='00000000-0000-0000-0000-000000000079' and active;
select set_config('fixture.reconsider_original',(select to_jsonb(a)::text from public.lat_assignments a where a.flight_number='LAT9876' and a.departure_date=(now() at time zone 'UTC')::date and a.state='planned'),false);
select set_config('fixture.reconsider_occ',(select count(*)::text from public.lat_auto_occurrences),false);
select set_config('fixture.reconsider_book',(select count(*)::text from public.aircraft_bookings),false);
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000079',false);
do $$declare a jsonb:=current_setting('fixture.reconsider_original')::jsonb;p jsonb;q jsonb;
begin
 p:=public.lat_assign_release_own(a->>'flight_number',(a->>'departure_date')::date,a->>'reg',(a->>'dep_at')::timestamptz,(a->>'arr_at')::timestamptz,a->>'departure',a->>'arrival',a->>'aircraft_type',null);
 if p->>'status' not in ('released','already_released') then raise exception 'Fixture release failed %',p;end if;
 q:=public.lat_service_rotation_today();if q->>'status'<>'empty' then raise exception 'Refusal should block auto-assignment %',q;end if;
 p:=public.lat_service_reconsider_preview();if p->>'flight'<>'LAT9876' or p->>'reg'<>'F-OFCL' then raise exception 'Missing reconsideration %',p;end if;
 perform set_config('fixture.reconsider_quote',p::text,false);
 begin perform public.lat_service_reconsider(jsonb_set(p,'{reg}','"F-WRONG"'));raise exception 'Tampering accepted';exception when serialization_failure then null;end;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000078',false);
do $$begin begin perform public.lat_service_reconsider(current_setting('fixture.reconsider_quote')::jsonb);raise exception 'Foreign refusal accepted';exception when serialization_failure then null;end;end$$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000079',false);
do $$declare p jsonb:=current_setting('fixture.reconsider_quote')::jsonb;q jsonb;begin
 q:=public.lat_service_reconsider(p);if q->>'status'<>'reconsidered' or q->>'flight'<>'LAT9876' then raise exception 'Reconsider failed %',q;end if;
 q:=public.lat_service_rotation_today();if q->>'status'<>'ready' or q->'candidate'->>'flight'<>'LAT9876' or jsonb_array_length(q->'rows')<3 or coalesce((q->'rows'->2->>'supplementary')::boolean,false) is not true then raise exception 'Extended rotation not available %',q;end if;
 if public.lat_service_reconsider_preview() is not null then raise exception 'Duplicate reconsideration offered';end if;
end $$;
reset role;
do $$begin
 if exists(select 1 from public.lat_assignment_declines where flight_number='LAT9876' and pilot_id='00000000-0000-0000-0000-000000000079')
  or (select count(*) from public.lat_assignment_decline_reconsiderations where flight_number='LAT9876' and pilot_id='00000000-0000-0000-0000-000000000079')<>1
  or not exists(select 1 from public.lat_assignments where flight_number='LAT9876' and state='released')
  or (select count(*) from public.lat_auto_occurrences)<>current_setting('fixture.reconsider_occ')::int
  or (select count(*) from public.aircraft_bookings)<>current_setting('fixture.reconsider_book')::int then raise exception 'Unintended changes after reconsideration';end if;
end $$;
-- A second actual dated flight enables a genuinely different option.
insert into public.aircraft_state(reg,type,location,condition,updated_at) values('F-OPT','B738','ZYBA',100,now());
insert into public.company_flights(number,dep_airport,arr_airport,dep_utc,block_min,aircraft_type,days)
 values('LAT9893','ZYBA','ZYBD','09:00',80,'B738',array[1,2,3,4,5,6,7]::smallint[]);
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
select public.lat_auto_set_rule('ZYBA','ZYBD','B738',null,45,true);
reset role;
insert into public.lat_auto_occurrences(departure_date,flight_number,departure,arrival,dep_at,arr_at,occupied_from,occupied_until,aircraft_type,source_type,source_at,rule_at,reg,initial_location,initial_state_at,block_min,turn_min,rotation_order)
 select (now() at time zone 'UTC')::date,f.number,f.dep_airport,f.arr_airport,t.dep,t.dep+interval '80 minutes',t.dep-interval '45 minutes',t.dep+interval '125 minutes','B738','B738',f.updated_at,r.updated_at,'F-OPT','ZYBA',s.updated_at,80,45,1
 from public.company_flights f join public.lat_auto_route_rules r on r.departure=f.dep_airport and r.arrival=f.arr_airport and r.aircraft_type='B738'
 cross join public.aircraft_state s cross join lateral(select date_trunc('minute',now()+interval '85 minutes') dep)t
 where f.number='LAT9893' and s.reg='F-OPT';
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000079',false);
do $$declare choices jsonb;p jsonb;q jsonb;begin
 choices:=public.lat_service_rotation_options();
 if jsonb_array_length(choices)<2 then raise exception 'Missing actual alternatives %',choices;end if;
 select value->'candidate' into strict p from jsonb_array_elements(choices) where value->'candidate'->>'flight'='LAT9893';
 begin perform public.lat_service_claim_option(jsonb_set(p,'{reg}','"F-WRONG"'));raise exception 'Tampering accepted';exception when serialization_failure then null;end;
 q:=public.lat_service_claim_option(p);if q->>'flight'<>'LAT9893' or q->>'status'<>'official' then raise exception 'Alternative not claimed %',q;end if;
end $$;
reset role;
do $$begin if not exists(select 1 from public.lat_assignments where flight_number='LAT9893' and state='planned') or exists(select 1 from public.aircraft_bookings where reg='F-OPT') then raise exception 'Alternative caused unintended booking';end if;end $$;
\else
\echo Skip timed fixture after 16 UTC; migration guards still executed
\endif
set role anon;
do $$begin begin perform public.lat_service_reconsider_preview();raise exception 'Anonymous reconsideration disclosed';exception when insufficient_privilege then null;end;end$$;
reset role;
\echo PASS explicit own-refusal reconsideration, audited history, tampering/foreign actor refused, no reservation or assignment.
