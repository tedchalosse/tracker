\set ON_ERROR_STOP on
\ir roster-optimal-forecast-postgres.sql
\ir ../supabase/pilot-support.sql
\ir ../supabase/pilot-support.sql
-- Purpose-built actual server assignment for isolated pilot IDs; no production data.
insert into auth.users values ('00000000-0000-0000-0000-000000000101'),('00000000-0000-0000-0000-000000000102');
insert into public.pilots(id,pseudo,is_admin,banned,created_at) values
 ('00000000-0000-0000-0000-000000000101','Pilote support fixture',false,false,now()),
 ('00000000-0000-0000-0000-000000000102','Autre support fixture',false,false,now());
insert into public.tracker_pilots(pilot_id,state) values ('00000000-0000-0000-0000-000000000101','active'),('00000000-0000-0000-0000-000000000102','active');
insert into public.aircraft_state(reg,type,location,condition,updated_at) values('F-SUPP','A320','ZYSA',100,now());
insert into public.lat_assign_availability(pilot_id,departure,starts_at,ends_at,active)
 values('00000000-0000-0000-0000-000000000101','ZYSA',date_trunc('hour',now()),date_trunc('hour',now())+interval '4 hours',true);
alter table public.lat_assignments disable trigger lat_auto_assignment_guard;
insert into public.lat_assignments(flight_number,departure_date,departure,arrival,aircraft_type,dep_at,arr_at,occupied_from,occupied_until,reg,pilot_id,availability_id,state_at,programme_at,qualification_at,state)
 select 'LAT9941S',(d.dep at time zone 'UTC')::date,'ZYSA','ZYSB','A320',d.dep,d.dep+interval '1 hour',d.dep-interval '45 minutes',d.dep+interval '1 hour 45 minutes','F-SUPP',v.pilot_id,v.id,now(),now(),now(),'planned'
 from public.lat_assign_availability v cross join lateral(select date_trunc('hour',now())+interval '1 hour' dep)d where v.pilot_id='00000000-0000-0000-0000-000000000101';
alter table public.lat_assignments enable trigger lat_auto_assignment_guard;
select set_config('fixture.support_day',(select departure_date::text from public.lat_assignments where flight_number='LAT9941S'),false);
select set_config('fixture.support_assignment',(select md5(to_jsonb(a)::text) from public.lat_assignments a where flight_number='LAT9941S'),false);
select set_config('fixture.support_book',(select md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by reg),'')) from public.aircraft_bookings x),false);
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000101',false);
do $$declare p jsonb;q jsonb;day date:=current_setting('fixture.support_day')::date;
begin
 p:=public.lat_support_report('OFP_REG',day,'LAT9941S','F-SUPP');
 if p->>'status'<>'open' then raise exception 'Failed report';end if;
 perform set_config('fixture.support_id',p->>'id',false);
 perform public.lat_support_report('OFP_REG',day,'LAT9941S','F-SUPP');
 q:=public.lat_support_read_own();if jsonb_array_length(q->'rows')<>1 or q->'rows'->0->>'reports'<>'2' then raise exception 'Duplicate issue not merged %',q;end if;
 begin perform public.lat_support_report('PATH:C:\\secret',day,'LAT9941S','F-SUPP');raise exception 'Arbitrary sensitive data accepted';exception when invalid_parameter_value then null;end;
 begin perform public.lat_support_report('OFP_REG',day,'LAT9941S','F-WRONG');raise exception 'Wrong aircraft accepted';exception when insufficient_privilege then null;end;
 begin perform public.lat_support_report('OFP_REG',day,null,null);raise exception 'Unverified flight allowed';exception when invalid_parameter_value then null;end;
 begin perform public.lat_support_read_direction();raise exception 'Ordinary pilot got all';exception when insufficient_privilege then null;end;
 begin perform public.lat_support_resolve((p->>'id')::bigint);raise exception 'Ordinary pilot resolved';exception when insufficient_privilege then null;end;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000102',false);
do $$declare q jsonb;day date:=current_setting('fixture.support_day')::date;
begin
 q:=public.lat_support_read_own();if jsonb_array_length(q->'rows')<>0 then raise exception 'Cross-pilot leak';end if;
 begin perform public.lat_support_report('OFP_REG',day,'LAT9941S','F-SUPP');raise exception 'Other flight accepted';exception when insufficient_privilege then null;end;
 perform public.lat_support_report('PLANNING_EMPTY',day,null,null);
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
do $$declare q jsonb;x jsonb;
begin
 q:=public.lat_support_read_direction();
 if jsonb_array_length(q->'rows')<>2 then raise exception 'Missing reports %',q;end if;
 select value into x from jsonb_array_elements(q->'rows') where value->>'flight'='LAT9941S';
 if x->>'code'<>'OFP_REG' or x->>'reg'<>'F-SUPP' or x->>'pilot' !~ '^LAT[0-9]+$' or x?'pilot_id' or x?'secret' then raise exception 'Wrong/unsafe DTO %',x;end if;
 if not public.lat_support_resolve((x->>'id')::bigint) or public.lat_support_resolve((x->>'id')::bigint) then raise exception 'Resolution not exact';end if;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000101',false);
do $$declare q jsonb;day date:=current_setting('fixture.support_day')::date;
begin
 q:=public.lat_support_read_own();if q->'rows'->0->>'status'<>'resolved' then raise exception 'Resolution not visible to pilot';end if;
 perform public.lat_support_report('OFP_REG',day,'LAT9941S','F-SUPP');
 q:=public.lat_support_read_own();if q->'rows'->0->>'status'<>'open' or q->'rows'->0->>'reports'<>'3' then raise exception 'Report reopen failed';end if;
end $$;
reset role;
do $$begin
 if (select md5(to_jsonb(a)::text) from public.lat_assignments a where flight_number='LAT9941S') is distinct from current_setting('fixture.support_assignment') or
 (select md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by reg),'')) from public.aircraft_bookings x) is distinct from current_setting('fixture.support_book') then raise exception 'Support modified flight or booking';end if;
end $$;
set role anon;
do $$begin begin perform public.lat_support_read_direction();raise exception 'Anon got assistance';exception when insufficient_privilege then null;end;end $$;
reset role;
\echo PASS volunteer diagnostics, exact personal flight, allowlisted code only, pilot scope, Direction resolution and reopen, no flight/booking writes.
