\set ON_ERROR_STOP on
\ir crew-roster-postgres.sql
\ir ../supabase/vols-programme.sql
\ir ../supabase/crew-roster-variety-preview.sql
\ir ../supabase/catalogue-reset-archive.sql
\ir ../supabase/catalogue-seasonal-programme.sql
do $$declare d date; season_name text;begin
 if (select count(*) from public.company_flights)<>126 then raise exception 'Missing templates';end if;
 foreach season_name in array ARRAY['winter','summer'] loop
  for d in select g::date from generate_series(case when season_name='winter' then date '2027-01-04' else date '2027-07-05' end,case when season_name='winter' then date '2027-01-10' else date '2027-07-11' end,interval '1 day')g loop
   if (select count(distinct f.aircraft_type) from public.company_flights f where f.dep_airport='LFPG' and public.lat_catalogue_operates(f,d))<>7 then raise exception 'Missing model on %',d;end if;
   if (select count(distinct f.aircraft_type) from public.company_flights f where f.dep_airport='LFPG' and public.lat_catalogue_operates(f,d) and f.aircraft_type in ('A359','B77W') and f.dep_utc>='18:00')<>2 then raise exception 'Missing evening widebody %',d;end if;
  end loop;
 end loop;
 if public.lat_catalogue_season('2027-03-27')<>'winter' or public.lat_catalogue_season('2027-03-28')<>'summer' or public.lat_catalogue_season('2027-10-31')<>'winter' then raise exception 'Wrong boundaries';end if;
 -- A winter next-day return continues during the first summer day, if its actual weekday is operated.
 if not exists(select 1 from public.company_flights f where f.season='winter' and f.season_offset=1 and 7::smallint=any(f.days) and public.lat_catalogue_operates(f,date '2027-03-28')) then raise exception 'Season boundary return lost';end if;
 if exists(select 1 from public.company_flights f where f.season='winter' and f.season_offset=0 and public.lat_catalogue_operates(f,date '2027-03-28')) then raise exception 'Winter outbound leaked into summer';end if;
end $$;
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
do $$declare p jsonb;d date:=(now() at time zone 'UTC')::date+1;begin
 p:=public.lat_roster_preview(d,d+2);
 if jsonb_array_length(p->'rows')=0 then raise exception 'No actual planning in regenerated catalogue: %',p;end if;
 perform set_config('fixture.season_roster',p::text,false);
 if public.lat_roster_publish(d,d+2,p)<>jsonb_array_length(p->'rows') then raise exception 'Publish roster';end if;
 p:=public.lat_auto_preview(d);
 if (p->>'selected_count')::int=0 then raise exception 'No official programme selected';end if;
 perform set_config('fixture.season_official',p::text,false);
end $$;
reset role;
do $$ declare d date:=(now() at time zone 'UTC')::date+1;begin
 if exists(select 1 from jsonb_array_elements(current_setting('fixture.season_roster')::jsonb->'rows') x join public.company_flights f on f.number=x->>'flight' where not public.lat_catalogue_operates(f,(x->>'date')::date)) then raise exception 'Offseason roster leak';end if;
 if exists(select 1 from jsonb_array_elements(current_setting('fixture.season_official')::jsonb->'rows') x join public.company_flights f on f.number=x->>'flight' where x->>'status'='candidate' and not public.lat_catalogue_operates(f,d)) then raise exception 'Offseason official leak';end if;
end $$;
select 'PASS 126 archived-network templates, seven models daily, two evening widebodies, IATA boundaries and real forecast/official seasonal validation' as result;
