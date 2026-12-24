\set ON_ERROR_STOP on
\ir crew-roster-postgres.sql
-- Actual historical/official source rows must remain identical. Create two
-- clearly unreferenced templates including an inactive one.
insert into public.company_flights(number,dep_airport,arr_airport,dep_utc,block_min,aircraft_type,days,active) values
 ('LAT971','LFPG','LFRS','09:05',80,'A320',array[1,2,3,4,5,6,7]::smallint[],true),
 ('LAT972','LFRS','LFPG','13:30',80,'A320',array[1,2,3,4,5,6,7]::smallint[],false);
select set_config('fixture.source_valid_before',coalesce((select jsonb_agg(jsonb_build_array(o.departure_date,o.flight_number,public.lat_auto_source_valid(o)) order by o.departure_date,o.flight_number) from public.lat_auto_occurrences o),'[]'::jsonb)::text,false);
select set_config('fixture.catalogue', (select count(*)::text from public.company_flights),false);
\ir ../supabase/catalogue-reset-archive.sql
do $$begin
 if exists(select 1 from public.company_flights where number in('LAT971','LAT972')) then raise exception 'Obsolete flights not deleted';end if;
 if (select count(*) from public.lat_catalogue_archive_20261224)<>current_setting('fixture.catalogue')::int then raise exception 'Incomplete archive';end if;
 if exists(select 1 from public.company_flights) then raise exception 'Catalog not emptied';end if;
 if current_setting('fixture.source_valid_before')::jsonb IS DISTINCT FROM coalesce((select jsonb_agg(jsonb_build_array(o.departure_date,o.flight_number,public.lat_auto_source_valid(o)) order by o.departure_date,o.flight_number) from public.lat_auto_occurrences o),'[]'::jsonb) then raise exception 'Lost official source validity';end if;
 if exists(select 1 from public.lat_assignments a where not exists(select 1 from public.lat_auto_occurrences o where o.departure_date=a.departure_date and o.flight_number=a.flight_number) and not exists(select 1 from public.company_flights f where f.number=a.flight_number)) then raise exception 'Lost legacy assignment source';end if;
end $$;
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
insert into public.company_flights(number,dep_airport,arr_airport,dep_utc,block_min,aircraft_type)
 select 'LAT96'||i, 'LFPG','LFBD','09:05',80,t
 from unnest(array['A319','A320','A321','A359','B738','B38M','B77W']) with ordinality q(t,i);
reset role;
do $$begin if (select count(distinct aircraft_type) from public.company_flights where number like 'LAT96%')<>7 then raise exception 'Missing model';end if;end $$;
select 'PASS archived exact catalogue, cleared all replaceable templates, preserved archived official source validity, all seven types accepted' as result;
