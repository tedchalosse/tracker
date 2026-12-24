begin;
-- LAT simulation: activation only. No live programme, assignment, booking
-- or aircraft state is modified by installing this module.
do $guard$
declare tab record; fp jsonb; fingerprints jsonb:='{}';
begin
 for tab in select c.oid,format('%I.%I',n.nspname,c.relname) fqname
 from pg_class c join pg_namespace n on n.oid=c.relnamespace
 where n.nspname='public' and c.relkind in('r','p') and c.relname in ('pilots','tracker_pilots','aircraft_state','aircraft_log','aircraft_bookings','company_flights','lat_assign_availability','lat_assign_qualifications','lat_assignments','lat_auto_settings','lat_auto_route_rules','lat_auto_days','lat_auto_occurrences','lat_crew_rosters','lat_late_dispatches','lat_parked_confirmations','lat_catalogue_archive_20261224','lat_catalogue_provenance_20261224','lat_assignment_declines') order by c.oid
 loop
  execute 'lock table '||tab.fqname||' in share mode nowait';
  execute format('select jsonb_build_array(count(*),md5(coalesce(string_agg(md5(to_jsonb(x)::text),'''' order by md5(to_jsonb(x)::text)),''''))) from %s x',tab.fqname) into fp;
  fingerprints:=fingerprints||jsonb_build_object(tab.fqname,fp);
 end loop;
 if (select count(*) from jsonb_object_keys(fingerprints))<>19 or to_regprocedure('public.lat_assign_release_own(text,date,text,timestamptz,timestamptz,text,text,text,timestamptz)') is null then raise exception 'LAT_TEST31_REQUIS';end if;
 perform set_config('lat.replan_guard',fingerprints::text,true);
end $guard$;
create table if not exists public.lat_programme_cancellations(
 departure_date date not null,flight_number text not null,
 reg text not null, cancelled_at timestamptz not null default now(), cancelled_by uuid references public.pilots(id) on delete set null,
 reason text not null check(reason in('future','unflown')),
 occurrence jsonb not null,dispatch jsonb,assignment jsonb,aircraft_snapshot jsonb not null,
 primary key(departure_date,flight_number)
);
alter table public.lat_programme_cancellations enable row level security;
revoke all on public.lat_programme_cancellations from public,anon,authenticated;

-- Company journal is optional in the isolated legacy stack; production uses it.
-- Fail closed if its expected structure changed. Never ignore a recorded arrival.
create or replace function public.lat_replan_company_logged(o public.lat_auto_occurrences) returns boolean
language plpgsql stable security definer set search_path='' as $$
declare found_log boolean:=false;
begin
 if to_regclass('public.company_flight_log') is not null then
  execute 'select exists(select 1 from public.company_flight_log l where l.dep=$1 and l.arr=$2 and regexp_replace(upper(btrim(l.flight_number)),''^LAT0+'',''LAT'')=regexp_replace($3,''^LAT0+'',''LAT'') and l.flown_at>=$4)' into found_log using o.departure,o.arrival,o.flight_number,o.occupied_from-interval '2 hours';
 end if;
 return found_log;
end $$;
revoke all on function public.lat_replan_company_logged(public.lat_auto_occurrences) from public,anon,authenticated;

-- Return a reason, never an assertion a flight is actually underway/completed.
-- The recorded location is not inferred from a scheduled arrival.
create or replace function public.lat_replan_status(o public.lat_auto_occurrences,s public.aircraft_state) returns text
language sql stable security definer set search_path='' as $$
 select case
  when not s.active or s.reg<>o.reg or s.location<>o.departure or s.updated_at>now()+interval '15 seconds' then 'POSITION_NON_CONFIRME'
  when exists(select 1 from public.aircraft_bookings b where b.reg=o.reg and b.until>now()) then 'RESERVATION_ACTIVE'
  when exists(select 1 from public.lat_assignments a where a.departure_date=o.departure_date and a.flight_number=o.flight_number and a.state='planned') then 'AFFECTATION_ACTIVE'
  when exists(select 1 from public.aircraft_log l where l.reg=o.reg and l.kind='vol' and l.at>=o.occupied_from-interval '2 hours' and
        ((l.dep=o.departure and l.arr=o.arrival) or regexp_replace(upper(btrim(l.callsign)),'^LAT0+','LAT')=regexp_replace(o.flight_number,'^LAT0+','LAT'))) then 'VOL_CONSIGNE'
  when public.lat_replan_company_logged(o) then 'VOL_CONSIGNE'
  when exists(select 1 from public.lat_auto_occurrences nxt where nxt.reg=o.reg and nxt.dep_at>o.dep_at) then 'ROTATION_SUIVANTE'
  when o.dep_at>now() then 'FUTUR'
  when o.arr_at<=now() then 'NON_EFFECTUE_A_CONFIRMER'
  when not public.lat_auto_source_valid(o) and not exists(select 1 from public.lat_assignments a where a.departure_date=o.departure_date and a.flight_number=o.flight_number) then 'ANCIEN_PROGRAMME_INVALIDE'
  else 'HORAIRE_EN_COURS'
 end
$$;
revoke all on function public.lat_replan_status(public.lat_auto_occurrences,public.aircraft_state) from public,anon,authenticated;

-- Exact snapshot for confirmation; no pilot identifier shown to the UI.
create or replace function public.lat_replan_row(o public.lat_auto_occurrences,s public.aircraft_state) returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('flight',o.flight_number,'date',o.departure_date,'reg',o.reg,'type',o.aircraft_type,
 'departure',o.departure,'arrival',o.arrival,'dep_at',o.dep_at,'arr_at',o.arr_at,'occupied_until',o.occupied_until,
 'state_at',s.updated_at,'location',s.location,'catalogue_valid',public.lat_auto_source_valid(o),
 'status',public.lat_replan_status(o,s))
$$;
revoke all on function public.lat_replan_row(public.lat_auto_occurrences,public.aircraft_state) from public,anon,authenticated;
create or replace function public.lat_replan_read() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare rows jsonb;history jsonb;
begin
 if not public.lat_assign_direction() then raise exception 'DIRECTION_SEULEMENT' using errcode='42501';end if;
 select coalesce(jsonb_agg(public.lat_replan_row(o,s) order by o.dep_at,o.flight_number),'[]'::jsonb) into rows
 from (select x.* from public.lat_auto_occurrences x join public.aircraft_state y on y.reg=x.reg where x.occupied_until>now() or x.arr_at>=y.updated_at order by x.dep_at,x.flight_number limit 200)o
 join public.aircraft_state s on s.reg=o.reg;
 select coalesce(jsonb_agg(jsonb_build_object('flight',a.flight_number,'date',a.departure_date,'reg',a.reg,'reason',a.reason,'cancelled_at',a.cancelled_at,
 'departure',a.occurrence->>'departure','arrival',a.occurrence->>'arrival','dep_at',a.occurrence->>'dep_at','arr_at',a.occurrence->>'arr_at') order by a.cancelled_at desc),'[]'::jsonb) into history
 from (select * from public.lat_programme_cancellations order by cancelled_at desc limit 30)a;
 return jsonb_build_object('rows',rows,'history',history);
end $$;

create or replace function public.lat_replan_cancel(p_expected jsonb,p_attested boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare o public.lat_auto_occurrences; s public.aircraft_state; snapshot jsonb; reason text; d jsonb; a jsonb;
begin
 if not public.lat_assign_direction() then raise exception 'DIRECTION_SEULEMENT' using errcode='42501';end if;
 if current_setting('transaction_isolation')<>'read committed' then raise exception 'ISOLATION_NON_SUPPORTEE' using errcode='40001';end if;
 if p_expected is null or jsonb_typeof(p_expected)<>'object' or length(p_expected::text)>4000 or p_attested is distinct from true or
    coalesce(p_expected->>'flight','') !~ '^LAT[0-9]{2,4}[A-Z]?$' or coalesce(p_expected->>'date','') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'REPROGRAMMATION_INVALIDE' using errcode='22023';end if;
 -- Lock all dependencies; fail fast, including against a concurrent reservation or flight completion.
 lock table public.company_flights,public.pilots,public.tracker_pilots,public.aircraft_state,public.aircraft_log,public.aircraft_bookings,public.lat_assignments,
 public.lat_auto_days,public.lat_auto_occurrences,public.lat_late_dispatches,public.lat_programme_cancellations in share row exclusive mode nowait;
 if to_regclass('public.company_flight_log') is not null then execute 'lock table public.company_flight_log in share row exclusive mode nowait';end if;
 if not public.lat_assign_direction() then raise exception 'DIRECTION_SEULEMENT' using errcode='42501';end if;
 select * into o from public.lat_auto_occurrences x where x.departure_date=(p_expected->>'date')::date and x.flight_number=p_expected->>'flight';
 if not found then return jsonb_build_object('status','not_confirmed');end if;
 select * into s from public.aircraft_state x where x.reg=o.reg;
 if not found then return jsonb_build_object('status','not_confirmed');end if;
 snapshot:=public.lat_replan_row(o,s);
 if snapshot is distinct from p_expected then return jsonb_build_object('status','changed');end if;
 reason:=snapshot->>'status';
 if reason not in('FUTUR','NON_EFFECTUE_A_CONFIRMER','ANCIEN_PROGRAMME_INVALIDE') then return jsonb_build_object('status','blocked','reason',reason);end if;
 -- Keep the exact occurrence, supplemental dispatch and released assignment in
 -- the private audit before removing only the blocking active occurrence.
 select to_jsonb(x) into d from public.lat_late_dispatches x where x.departure_date=o.departure_date and x.flight_number=o.flight_number;
 select to_jsonb(x) into a from public.lat_assignments x where x.departure_date=o.departure_date and x.flight_number=o.flight_number;
 insert into public.lat_programme_cancellations(departure_date,flight_number,reg,cancelled_by,reason,occurrence,dispatch,assignment,aircraft_snapshot)
 values(o.departure_date,o.flight_number,o.reg,auth.uid(),case when reason='FUTUR' then 'future' else 'unflown' end,to_jsonb(o),d,a,to_jsonb(s));
 delete from public.lat_late_dispatches x where x.departure_date=o.departure_date and x.flight_number=o.flight_number;
 delete from public.lat_auto_occurrences x where x.departure_date=o.departure_date and x.flight_number=o.flight_number;
 if not found then raise exception 'OCCURRENCE_MODIFIEE' using errcode='40001';end if;
 update public.lat_auto_days x set selected_count=(select count(*) from public.lat_auto_occurrences z where z.departure_date=o.departure_date)
 where x.departure_date=o.departure_date;
 -- No aircraft state, booking, qualification, availability, historic assignment,
 -- catalogue, completed flight or other official occurrence is changed.
 return jsonb_build_object('status','cancelled','flight',o.flight_number,'reg',o.reg);
end $$;
revoke all on function public.lat_replan_read(),public.lat_replan_cancel(jsonb,boolean) from public,anon,authenticated;
grant execute on function public.lat_replan_read(),public.lat_replan_cancel(jsonb,boolean) to authenticated;

-- An explicitly cancelled dated occurrence must not be offered again as a
-- supplementary departure or night invitation with the same flight identity.
do $patch$
declare def text; needle text; rank_old text:='order by return_to_base desc nulls last,difference,g.dep,f.number,s.reg,v.id limit 16'; rank_new text:='order by return_to_base desc nulls last,row_number() over(partition by (s.type in (''A359'',''B77W'')) order by abs(extract(epoch from (g.dep-((d+f.dep_utc::time) at time zone ''UTC'')))),g.dep,f.number,s.reg,v.id),difference,g.dep,f.number,s.reg,v.id limit 16'; addition text:='and not exists(select 1 from public.lat_programme_cancellations z where z.departure_date=d and regexp_replace(z.flight_number,''^LAT0+'',''LAT'')=regexp_replace(f.number,''^LAT0+'',''LAT''))';
begin
 def:=pg_get_functiondef('public.lat_late_preview(text,timestamptz)'::regprocedure);
 needle:='and not exists(select 1 from public.lat_auto_occurrences o where o.departure_date=d and regexp_replace(o.flight_number,''^LAT0+'',''LAT'')=regexp_replace(f.number,''^LAT0+'',''LAT''))';
 if position(addition in def)=0 then
  if (length(def)-length(replace(def,needle,'')))/length(needle)<>1 then raise exception 'LAT_LATE_VERSION_INATTENDUE';end if;
  def:=replace(def,needle,needle||E'\n  '||addition);
 end if;
 if position(rank_new in def)=0 then
  if (length(def)-length(replace(def,rank_old,'')))/length(rank_old)<>1 then raise exception 'LAT_CLASSEMENT_VERSION_INATTENDUE';end if;
  def:=replace(def,rank_old,rank_new);
 end if;
 execute def;
 def:=pg_get_functiondef('public.lat_late_service_preview(text,timestamptz)'::regprocedure);
 needle:='and not exists(select 1 from public.lat_auto_occurrences a where a.departure_date=d and regexp_replace(a.flight_number,''^LAT0+'',''LAT'')=regexp_replace(f.number,''^LAT0+'',''LAT''))';
 if position(addition in def)=0 then
  if (length(def)-length(replace(def,needle,'')))/length(needle)<>2 then raise exception 'LAT_SERVICE_VERSION_INATTENDUE';end if;
  execute replace(def,needle,needle||E'\n      '||addition);
 end if;
end $patch$;
do $guard$
declare tab record; fp jsonb; fingerprints jsonb:='{}';
begin
 for tab in select c.oid,format('%I.%I',n.nspname,c.relname) fqname
 from pg_class c join pg_namespace n on n.oid=c.relnamespace
 where n.nspname='public' and c.relkind in('r','p') and c.relname in ('pilots','tracker_pilots','aircraft_state','aircraft_log','aircraft_bookings','company_flights','lat_assign_availability','lat_assign_qualifications','lat_assignments','lat_auto_settings','lat_auto_route_rules','lat_auto_days','lat_auto_occurrences','lat_crew_rosters','lat_late_dispatches','lat_parked_confirmations','lat_catalogue_archive_20261224','lat_catalogue_provenance_20261224','lat_assignment_declines') order by c.oid
 loop
  execute format('select jsonb_build_array(count(*),md5(coalesce(string_agg(md5(to_jsonb(x)::text),'''' order by md5(to_jsonb(x)::text)),''''))) from %s x',tab.fqname) into fp;
  fingerprints:=fingerprints||jsonb_build_object(tab.fqname,fp);
 end loop;
 if fingerprints is distinct from current_setting('lat.replan_guard')::jsonb then raise exception 'LAT_DONNEES_MODIFIEES';end if;
 if has_function_privilege('anon','public.lat_replan_read()','EXECUTE') or has_function_privilege('anon','public.lat_replan_cancel(jsonb,boolean)','EXECUTE') or not has_function_privilege('authenticated','public.lat_replan_cancel(jsonb,boolean)','EXECUTE') or has_table_privilege('authenticated','public.lat_programme_cancellations','SELECT') or has_table_privilege('authenticated','public.lat_programme_cancellations','INSERT') then raise exception 'LAT_PRIVILEGES_INCORRECTS';end if;
 if not exists(select 1 from pg_class where oid='public.lat_programme_cancellations'::regclass and relrowsecurity) then raise exception 'LAT_RLS_INCORRECT';end if;
end $guard$;
notify pgrst,'reload schema';
commit;
select 'LAT_REPROGRAMMATION_INSTALLEE_DONNEES_INCHANGEES' resultat,19 tables_controlees;
