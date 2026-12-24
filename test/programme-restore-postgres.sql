\set ON_ERROR_STOP on
\ir programme-replan-postgres.sql
\ir ../supabase/programme-restore.sql
\ir ../supabase/programme-restore.sql
-- The prior fixture contains LAT9788/F-CANC with archived occurrence and
-- two pilots' refusals. Only the requesting pilot may explicitly reverse theirs.
select current_setting('fixture.cancel_day')::date=(now() at time zone 'UTC')::date and ((now()+interval '60 minutes') at time zone 'UTC')::date=(now() at time zone 'UTC')::date as run_restore \gset
\if :run_restore
select set_config('fixture.restore_archive',(select cancelled_at::text from public.lat_programme_cancellations where flight_number='LAT9788'),false);
select set_config('fixture.restore_after',date_trunc('minute',now()+interval '60 minutes')::text,false);
select set_config('fixture.restore_others',(select md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by flight_number,departure_date),'')) from public.lat_auto_occurrences x where flight_number<>'LAT9788'),false);
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000007',false);
do $$begin
 begin perform public.lat_reprogram_quote(current_setting('fixture.cancel_day')::date,'LAT9788',current_setting('fixture.restore_archive')::timestamptz,current_setting('fixture.restore_after')::timestamptz);raise exception 'ordinary pilot quote accepted';exception when insufficient_privilege then null;end;
 begin perform public.lat_reprogram_candidates('ZZCA',current_setting('fixture.restore_after')::timestamptz,'LAT9788','F-CANC');raise exception 'private candidate bypass reachable';exception when insufficient_privilege then null;end;
end $$;
reset role;
-- Explicit Direction pilot fixture. The server still validates their own qualification and slot.
update public.pilots set is_admin=true where id='00000000-0000-0000-0000-000000000006';
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000006',false);
do $$declare q jsonb;begin
 if public.lat_reprogram_quote(current_setting('fixture.cancel_day')::date,'LAT9788',current_setting('fixture.restore_archive')::timestamptz,now())->>'status'<>'unavailable' then raise exception 'immediate departure accepted';end if;
 q:=public.lat_reprogram_quote(current_setting('fixture.cancel_day')::date,'LAT9788',current_setting('fixture.restore_archive')::timestamptz,current_setting('fixture.restore_after')::timestamptz);
 if q->>'status'<>'eligible' or q->'candidate'->>'reg'<>'F-CANC' or q->'candidate'->>'flight'<>'LAT9788' then raise exception 'new exact quote failed %',q;end if;
 perform set_config('fixture.restore_quote',q::text,false);
 begin perform public.lat_reprogram_confirm(jsonb_set(q,'{candidate,reg}','"F-WRONG"'));raise exception 'tampered preview accepted';exception when serialization_failure then null;end;
end $$;
reset role;
do $$begin if exists(select 1 from public.lat_auto_occurrences where flight_number='LAT9788') or (select count(*) from public.lat_assignment_declines where flight_number='LAT9788')<>2 then raise exception 'quote changed programme or refusals';end if;end $$;
set role authenticated;
do $$declare r jsonb;begin
 r:=public.lat_reprogram_confirm(current_setting('fixture.restore_quote')::jsonb);
 if r->>'status'<>'official' or r->>'reg'<>'F-CANC' then raise exception 'restore failed %',r;end if;
 if not exists(select 1 from jsonb_array_elements(public.lat_replan_read()->'history') x where x->>'flight'='LAT9788' and x->>'reprogrammed_at' is not null) then raise exception 'reprogram history absent';end if;
end $$;
reset role;
do $$begin
 if not exists(select 1 from public.lat_auto_occurrences where flight_number='LAT9788' and dep_at=current_setting('fixture.restore_after')::timestamptz and reg='F-CANC')
 or not exists(select 1 from public.lat_assignments where flight_number='LAT9788' and state='planned' and pilot_id='00000000-0000-0000-0000-000000000006' and dep_at=current_setting('fixture.restore_after')::timestamptz)
 or not exists(select 1 from public.lat_programme_cancellations where flight_number='LAT9788' and reprogrammed_at is not null and occurrence->>'reg'='F-CANC' and reprogrammed_occurrence->>'reg'='F-CANC' and previous_refusal->>'pilot_id'='00000000-0000-0000-0000-000000000006')
 or exists(select 1 from public.lat_assignment_declines where flight_number='LAT9788' and pilot_id='00000000-0000-0000-0000-000000000006')
 or not exists(select 1 from public.lat_assignment_declines where flight_number='LAT9788' and pilot_id='00000000-0000-0000-0000-000000000007')
 or exists(select 1 from public.aircraft_bookings where reg='F-CANC')
 or (select md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by flight_number,departure_date),'')) from public.lat_auto_occurrences x where flight_number<>'LAT9788')<>current_setting('fixture.restore_others')
 then raise exception 'restore lost audit, foreign refusal, or mutated reservation/programme';end if;
end $$;
-- A later cancellation creates a second immutable history event.
set role authenticated;
do $$declare dep timestamptz:=current_setting('fixture.restore_after')::timestamptz;d date:=current_setting('fixture.cancel_day')::date;r jsonb;begin
 if public.lat_assign_release_own('LAT9788',d,'F-CANC',dep,dep+interval '1 hour','ZZCA','ZZCB','A320')->>'status'<>'released' then raise exception 'second withdrawal failed';end if;
 select value into r from jsonb_array_elements(public.lat_replan_read()->'rows') where value->>'flight'='LAT9788';
 if public.lat_replan_cancel(r,true)->>'status'<>'cancelled' then raise exception 'second archive failed';end if;
end $$;
reset role;
do $$begin
 if (select count(*) from public.lat_programme_cancellations where flight_number='LAT9788')<>2 or (select count(*) from public.lat_programme_cancellations where flight_number='LAT9788' and reprogrammed_at is null)<>1 then raise exception 'cancellation history was overwritten';end if;
end $$;
select 'PASS explicit same-day exact reprogram, refusal reversal audited, no reservation, retained other pilot refusal and second cancellation history' result;
\else
select 'Skipped exact same-day fixture near UTC midnight (no 45-min departure window)' result;
\endif
