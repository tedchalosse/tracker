\set ON_ERROR_STOP on
-- Reuse full existing isolated crew, late-departure and continuation tests, then
-- install the new preview function twice to prove the migration is idempotent.
\ir crew-roster-postgres.sql
\ir ../supabase/crew-roster-variety-activation.sql
\ir ../supabase/crew-roster-variety-activation.sql
insert into public.aircraft_state(reg,type,location,condition,updated_at) values
 ('F-VARA','A319','EDDF',99,now()),('F-VARB','A320','EDDF',99,now()),
 ('F-VARC','B38M','EDDF',99,now()),('F-VARD','B77W','EDDF',52,now());
insert into public.company_flights(number,dep_airport,arr_airport,dep_utc,block_min,aircraft_type,days) values
 ('LAT951','EDDF','EDDM','09:00',60,'A319',array[1,2,3,4,5,6,7]::smallint[]),
 ('LAT952','EDDM','EDDF','13:00',60,'A319',array[1,2,3,4,5,6,7]::smallint[]),
 ('LAT953','EDDF','EDDB','10:00',60,'A320',array[1,2,3,4,5,6,7]::smallint[]),
 ('LAT954','EDDB','EDDF','14:00',60,'A320',array[1,2,3,4,5,6,7]::smallint[]),
 ('LAT955','EDDF','EHAM','10:30',60,'A320',array[1,2,3,4,5,6,7]::smallint[]),
 ('LAT956','EHAM','EDDF','14:30',60,'A320',array[1,2,3,4,5,6,7]::smallint[]),
 ('LAT957','EDDF','LOWW','08:00',60,'B38M',array[1,2,3,4,5,6,7]::smallint[]),
 ('LAT958','LOWW','EDDF','12:00',60,'B38M',array[1,2,3,4,5,6,7]::smallint[]),
 ('LAT959','EDDF','KJFK','09:30',540,'B77W',array[1,2,3,4,5,6,7]::smallint[]);
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
select public.lat_auto_set_rule('EDDF','EDDM','A319',null,45,true);
select public.lat_auto_set_rule('EDDM','EDDF','A319',null,45,true);
select public.lat_auto_set_rule('EDDF','EDDB','A320',null,45,true);
select public.lat_auto_set_rule('EDDB','EDDF','A320',null,45,true);
select public.lat_auto_set_rule('EDDF','EHAM','A320',null,45,true);
select public.lat_auto_set_rule('EHAM','EDDF','A320',null,45,true);
select public.lat_auto_set_rule('EDDF','LOWW','B38M',null,45,true);
select public.lat_auto_set_rule('LOWW','EDDF','B38M',null,45,true);
select public.lat_auto_set_rule('EDDF','KJFK','B77W',null,120,true);
select public.lat_assign_qualify('LAT002','A319',true);
select public.lat_assign_qualify('LAT002','B77W',true);
select set_config('fixture.variety.first',(current_setting('fixture.day')::date+5)::text,false);
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',false);
select public.lat_roster_calendar((select jsonb_agg(jsonb_build_object('start',d::date::text||'T07:00:00Z','end',d::date::text||'T20:00:00Z','departure','EDDF')) from generate_series(current_setting('fixture.variety.first')::date,current_setting('fixture.variety.first')::date+5,interval '1 day') d));
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
do $$declare first_day date:=current_setting('fixture.variety.first')::date; p jsonb; q jsonb;begin
 p:=public.lat_roster_preview(first_day,first_day+5);
 q:=public.lat_roster_preview(first_day,first_day+5);
 if p is distinct from q then raise exception 'Unstable preview';end if;
 if jsonb_array_length(p->'rows')<>12 then raise exception 'Expected 6 return services: %',p;end if;
 if (select count(distinct x->>'arrival') from jsonb_array_elements(p->'rows') x where x->>'leg'='1')<>3 then raise exception 'No route variety: %',p;end if;
 if (select count(distinct x->>'type') from jsonb_array_elements(p->'rows') x where x->>'leg'='1')<>2 then raise exception 'No model variety: %',p;end if;
 if exists(select 1 from jsonb_array_elements(p->'rows') x where x->>'pilot'<>'LAT002' or x->>'type' not in('A319','A320')) then raise exception 'Unqualified or unavailable aircraft';end if;
 if exists(select 1 from (
    select x->>'date' as d,count(*) as n,count(distinct x->>'reg') as regs,
      min(x->>'departure') filter(where x->>'leg'='1') as dep,
      min(x->>'arrival') filter(where x->>'leg'='2') as arr,
      min(x->>'arrival') filter(where x->>'leg'='1') as turn_arr,
      min(x->>'departure') filter(where x->>'leg'='2') as turn_dep
    from jsonb_array_elements(p->'rows') x group by x->>'date'
  ) t where n<>2 or regs<>1 or dep<>'EDDF' or arr<>'EDDF' or turn_arr<>turn_dep) then raise exception 'Wrong rotation or aircraft switch';end if;
 if exists(select 1 from (select x->>'arrival' as dest,lag(x->>'arrival') over(order by x->>'date') as prev from jsonb_array_elements(p->'rows') x where x->>'leg'='1') t where dest=prev) then raise exception 'Unnecessary repeated route';end if;
 if public.lat_roster_publish(first_day,first_day+5,p)<>12 then raise exception 'Publication did not reproduce preview';end if;
 raise notice 'Diversified services: %',(select jsonb_agg(jsonb_build_object('date',x->>'date','destination',x->>'arrival','model',x->>'type')) from jsonb_array_elements(p->'rows') x where x->>'leg'='1');
end$$;
reset role;
select 'PASS variety across routes and qualified models, deterministic publishing, same-aircraft roundtrips and unavailable aircraft excluded' as result;
