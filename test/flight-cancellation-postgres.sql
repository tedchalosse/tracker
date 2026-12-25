\set ON_ERROR_STOP on
-- Reproduce the full isolated Test48 baseline, including both optional modules,
-- then verify *every* existing public data table remains unchanged.
\ir integrated-test48-postgres.sql
insert into auth.users values ('00000000-0000-0000-0000-000000000799');
insert into public.pilots(id,pseudo,is_admin,banned,created_at) values
 ('00000000-0000-0000-0000-000000000799','Inactive cancellation fixture',false,false,now());
do $$
declare tab record; fp jsonb; fingerprints jsonb:='{}';
begin
 for tab in select format('%I.%I',n.nspname,c.relname) fqname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in('r','p') order by c.oid
 loop execute format('select jsonb_build_array(count(*),md5(coalesce(string_agg(md5(to_jsonb(x)::text),'''' order by md5(to_jsonb(x)::text)),''''))) from %s x',tab.fqname) into fp;
 fingerprints:=fingerprints||jsonb_build_object(tab.fqname,fp);end loop;
 perform set_config('fixture.cancel_before',fingerprints::text,false);
end $$;
\ir ../supabase/test49-flight-cancellations.sql
\ir ../supabase/test49-flight-cancellations.sql
select set_config('fixture.cancel_pilot1',public.lat_assign_matricule('00000000-0000-0000-0000-000000000101'),false);
select set_config('fixture.cancel_pilot2',public.lat_assign_matricule('00000000-0000-0000-0000-000000000102'),false);
select set_config('fixture.cancel_admin',public.lat_assign_matricule('00000000-0000-0000-0000-000000000092'),false);
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000101',false);
do $$
declare at_now timestamptz:=now(); x jsonb;
begin
 x:=public.lat_cancelled_flight_record(current_setting('fixture.cancel_pilot1'),'10000000-0000-0000-0000-000000000001',at_now,'LAT3146','LFPG','ENGM','F-HLAW','METEO','Brouillard');
 if x->>'id'<>'10000000-0000-0000-0000-000000000001' then raise exception 'not saved';end if;
 perform public.lat_cancelled_flight_record(current_setting('fixture.cancel_pilot1'),'10000000-0000-0000-0000-000000000001',at_now,'LAT3146','LFPG','ENGM','F-HLAW','METEO','Brouillard');
 begin perform public.lat_cancelled_flight_record(current_setting('fixture.cancel_pilot1'),'10000000-0000-0000-0000-000000000001',at_now,'LAT3146','LFPG','ENGM','F-HLAW','METEO','Modifié');raise exception 'mutation accepted';exception when invalid_parameter_value then null;end;
 begin perform public.lat_cancelled_flight_record(current_setting('fixture.cancel_pilot1'),'20000000-0000-0000-0000-000000000001',at_now,null,null,null,null,'AUTRE','');raise exception 'empty other accepted';exception when invalid_parameter_value then null;end;
 begin perform public.lat_cancelled_flight_record(current_setting('fixture.cancel_pilot1'),'20000000-0000-0000-0000-000000000001',at_now,null,null,null,null,'AUTRE',repeat('x',161));raise exception 'oversize accepted';exception when invalid_parameter_value then null;end;
 begin perform public.lat_cancelled_flight_record(current_setting('fixture.cancel_pilot1'),'20000000-0000-0000-0000-000000000001',at_now-interval '31 days',null,null,null,null,'METEO','');raise exception 'stale accepted';exception when invalid_parameter_value then null;end;
 begin perform public.lat_cancelled_flight_record(current_setting('fixture.cancel_pilot2'),'20000000-0000-0000-0000-000000000001',at_now,null,null,null,null,'METEO','');raise exception 'mismatched pilot accepted';exception when insufficient_privilege then null;end;
 begin perform public.lat_cancelled_flight_direction(current_setting('fixture.cancel_pilot1'));raise exception 'non-Direction read';exception when insufficient_privilege then null;end;
 begin perform 1 from public.lat_cancelled_flights;raise exception 'direct read allowed';exception when insufficient_privilege then null;end;
 begin insert into public.lat_cancelled_flights(pilot_id,event_id,declared_at,code)values('00000000-0000-0000-0000-000000000102','20000000-0000-0000-0000-000000000001',now(),'METEO');raise exception 'direct insert allowed';exception when insufficient_privilege then null;end;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000102',false);
select public.lat_cancelled_flight_record(current_setting('fixture.cancel_pilot2'),'10000000-0000-0000-0000-000000000001',now(),null,null,null,null,'IMPREVU','');
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000799',false);
do $$begin
 begin perform public.lat_cancelled_flight_record(current_setting('fixture.cancel_pilot1'),'20000000-0000-0000-0000-000000000001',now(),null,null,null,null,'METEO','');raise exception 'inactive allowed';exception when insufficient_privilege then null;end;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000092',false);
do $$declare r jsonb;begin
 begin perform public.lat_cancelled_flight_direction(current_setting('fixture.cancel_pilot1'));raise exception 'mismatched Direction identity accepted';exception when insufficient_privilege then null;end;
 r:=public.lat_cancelled_flight_direction(current_setting('fixture.cancel_admin'))->'rows';
 if jsonb_array_length(r)<>2 or not exists(select 1 from jsonb_array_elements(r) x where x->>'pilot'=current_setting('fixture.cancel_pilot1') and x->>'code'='METEO' and x->>'detail'='Brouillard' and x->>'from'='LFPG' and x->>'to'='ENGM')
  or not exists(select 1 from jsonb_array_elements(r) x where x->>'pilot'=current_setting('fixture.cancel_pilot2') and x->>'code'='IMPREVU') then raise exception 'Direction read incorrect';end if;
end $$;
reset role;
set role anon;
do $$begin
 begin perform public.lat_cancelled_flight_direction(current_setting('fixture.cancel_admin'));raise exception 'anonymous read';exception when insufficient_privilege then null;end;
end $$;
reset role;
do $$begin
 if (select count(*) from public.lat_cancelled_flights)<>2 then raise exception 'duplicate cancellation';end if;
end $$;
select 'PASS isolated role/RLS and immutable declared cancellations' as result;
\ir ../supabase/test49-flight-cancellations.sql
do $$
declare tab record; fp jsonb; fingerprints jsonb:='{}';
begin
 for tab in select format('%I.%I',n.nspname,c.relname) fqname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in('r','p') and c.relname<>'lat_cancelled_flights' order by c.oid
 loop execute format('select jsonb_build_array(count(*),md5(coalesce(string_agg(md5(to_jsonb(x)::text),'''' order by md5(to_jsonb(x)::text)),''''))) from %s x',tab.fqname) into fp;
 fingerprints:=fingerprints||jsonb_build_object(tab.fqname,fp);end loop;
 if fingerprints is distinct from current_setting('fixture.cancel_before')::jsonb then raise exception 'Existing Test48 table data changed';end if;
 if (select count(*) from public.lat_cancelled_flights)<>2 then raise exception 'Reinstall changed cancellation rows';end if;
end $$;
\echo PASS complete Test48 baseline unchanged, optional Test49 module idempotent.
