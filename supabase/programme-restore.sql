begin;
-- Same-day explicit reprogramming for the authenticated Direction pilot.
-- Installation preserves all historic rows and operational data.
do $guard$
declare tab record; fp jsonb; fingerprints jsonb:='{}';
begin
 for tab in select c.oid,format('%I.%I',n.nspname,c.relname) fqname
 from pg_class c join pg_namespace n on n.oid=c.relnamespace
 where n.nspname='public' and c.relkind in('r','p') and c.relname in ('pilots','tracker_pilots','aircraft_state','aircraft_log','aircraft_bookings','company_flights','lat_assign_availability','lat_assign_qualifications','lat_assignments','lat_auto_settings','lat_auto_route_rules','lat_auto_days','lat_auto_occurrences','lat_crew_rosters','lat_late_dispatches','lat_parked_confirmations','lat_catalogue_archive_20261224','lat_catalogue_provenance_20261224','lat_assignment_declines','lat_programme_cancellations') order by c.oid
 loop
  execute 'lock table '||tab.fqname||' in share mode nowait';
  execute format('select jsonb_build_array(count(*),md5(coalesce(string_agg(md5((to_jsonb(x) - ''reprogrammed_at'' - ''reprogrammed_by'' - ''reprogrammed_dep_at'' - ''reprogrammed_occurrence'' - ''previous_refusal'')::text),'''' order by md5((to_jsonb(x) - ''reprogrammed_at'' - ''reprogrammed_by'' - ''reprogrammed_dep_at'' - ''reprogrammed_occurrence'' - ''previous_refusal'')::text)),''''))) from %s x',tab.fqname) into fp;
  fingerprints:=fingerprints||jsonb_build_object(tab.fqname,fp);
 end loop;
 if (select count(*) from jsonb_object_keys(fingerprints))<>20 or to_regprocedure('public.lat_replan_cancel(jsonb,boolean)') is null then raise exception 'LAT_TEST32_REQUIS';end if;
 perform set_config('lat.restore_guard',fingerprints::text,true);
end $guard$;
lock table public.lat_programme_cancellations in access exclusive mode nowait;
alter table public.lat_programme_cancellations add column if not exists reprogrammed_at timestamptz;
alter table public.lat_programme_cancellations add column if not exists reprogrammed_by uuid references public.pilots(id) on delete set null;
alter table public.lat_programme_cancellations add column if not exists reprogrammed_dep_at timestamptz;
alter table public.lat_programme_cancellations add column if not exists reprogrammed_occurrence jsonb;
alter table public.lat_programme_cancellations add column if not exists previous_refusal jsonb;
-- Retain each cancellation/reprogramming event, even when one occurrence is
-- explicitly reprogrammed more than once. Only one unresolved archive per key.
do $keys$
declare n text; cols int;
begin
 select conname,cardinality(conkey) into n,cols from pg_constraint where conrelid='public.lat_programme_cancellations'::regclass and contype='p';
 if cols=2 and n='lat_programme_cancellations_pkey' then
  alter table public.lat_programme_cancellations drop constraint lat_programme_cancellations_pkey;
  alter table public.lat_programme_cancellations add primary key(departure_date,flight_number,cancelled_at);
 elsif cols is distinct from 3 then raise exception 'LAT_ARCHIVE_CLE_INATTENDUE';end if;
end $keys$;
create unique index if not exists lat_programme_one_unresolved_cancel on public.lat_programme_cancellations(departure_date,flight_number) where reprogrammed_at is null;
alter table public.lat_programme_cancellations enable row level security;
revoke all on public.lat_programme_cancellations from public,anon,authenticated;

-- Clone the *audited current* eligibility calculator as a private helper.
-- Narrow it to one authorised archived flight and registration. The public
-- late-departure search remains unchanged, and no caller can invoke this
-- helper directly to bypass an archived occurrence or a released assignment.
do $clone$
declare def text:=pg_get_functiondef('public.lat_late_preview(text,timestamptz)'::regprocedure);
 header text:='public.lat_late_preview(p_departure text, p_after timestamp with time zone)';
 filter_marker text:='where public.lat_catalogue_operates(f,d) and f.dep_airport=origin';
 decline_marker text:='and not exists(select 1 from public.lat_assignments pa where pa.departure_date=d and regexp_replace(pa.flight_number,''^LAT0+'',''LAT'')=regexp_replace(f.number,''^LAT0+'',''LAT''))';
 archive_marker text:='and not exists(select 1 from public.lat_programme_cancellations z where z.departure_date=d and regexp_replace(z.flight_number,''^LAT0+'',''LAT'')=regexp_replace(f.number,''^LAT0+'',''LAT''))';
begin
 if (length(def)-length(replace(def,header,'')))/length(header)<>1 or
    (length(def)-length(replace(def,filter_marker,'')))/length(filter_marker)<>1 or
    (length(def)-length(replace(def,decline_marker,'')))/length(decline_marker)<>1 or
    (length(def)-length(replace(def,archive_marker,'')))/length(archive_marker)<>1 then raise exception 'LAT_CALCUL_VERSION_INATTENDUE';end if;
 def:=replace(def,header,'public.lat_reprogram_candidates(p_departure text, p_after timestamp with time zone, p_flight text, p_reg text)');
 def:=replace(def,filter_marker,filter_marker||' and f.number=p_flight and s.reg=p_reg');
 def:=replace(def,decline_marker,'and not exists(select 1 from public.lat_assignments pa where pa.departure_date=d and pa.state=''planned'' and regexp_replace(pa.flight_number,''^LAT0+'',''LAT'')=regexp_replace(f.number,''^LAT0+'',''LAT''))');
 def:=replace(def,archive_marker,'');execute def;
end $clone$;
revoke all on function public.lat_reprogram_candidates(text,timestamptz,text,text) from public,anon,authenticated;

create or replace function public.lat_reprogram_quote(p_day date,p_flight text,p_cancelled_at timestamptz,p_after timestamptz) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare h public.lat_programme_cancellations; result jsonb; e jsonb; d date:=(now() at time zone 'UTC')::date;
begin
 if not public.lat_assign_direction() then raise exception 'DIRECTION_SEULEMENT' using errcode='42501';end if;
 if p_day is null or p_day<>d or p_flight is null or p_flight !~ '^LAT[0-9]{2,4}[A-Z]?$' or p_cancelled_at is null
 or p_after is null or not isfinite(p_cancelled_at) or not isfinite(p_after) or p_after<now()+interval '45 minutes' or (p_after at time zone 'UTC')::date<>d or date_trunc('minute',p_after)<>p_after then
  return jsonb_build_object('status','unavailable','reason','HEURE_OU_DATE_NON_ADMISE');end if;
 select * into h from public.lat_programme_cancellations a where a.departure_date=p_day and a.flight_number=p_flight and a.cancelled_at=p_cancelled_at and a.reprogrammed_at is null;
 if not found then return jsonb_build_object('status','unavailable','reason','ARCHIVE_NON_CONFIRMEE');end if;
 result:=public.lat_reprogram_candidates(h.occurrence->>'departure',p_after,h.flight_number,h.reg);
 select value into e from jsonb_array_elements(result->'rows') where value->>'flight'=h.flight_number and value->>'reg'=h.reg
 and value->>'departure'=h.occurrence->>'departure' and value->>'arrival'=h.occurrence->>'arrival' and value->>'type'=h.occurrence->>'aircraft_type';
 if not found then return jsonb_build_object('status','unavailable','reason',coalesce(result->>'reason','NO_COMPATIBLE_DEPARTURE'));end if;
 return jsonb_build_object('status','eligible','day',p_day,'flight',p_flight,'cancelled_at',p_cancelled_at,'requested_dep',p_after,'candidate',e);
end $$;

create or replace function public.lat_reprogram_confirm(p_expected jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare d date:=(now() at time zone 'UTC')::date; me uuid:=auth.uid(); q jsonb;e jsonb;h public.lat_programme_cancellations;decline jsonb;occ public.lat_auto_occurrences;
begin
 if not public.lat_assign_direction() then raise exception 'DIRECTION_SEULEMENT' using errcode='42501';end if;
 if current_setting('transaction_isolation')<>'read committed' then raise exception 'ISOLATION_NON_SUPPORTEE' using errcode='40001';end if;
 if p_expected is null or jsonb_typeof(p_expected)<>'object' or length(p_expected::text)>10000 or p_expected->>'status'<>'eligible' then raise exception 'APERCU_INVALIDE' using errcode='22023';end if;
 lock table public.company_flights,public.pilots,public.tracker_pilots,public.aircraft_state,public.aircraft_log,public.aircraft_bookings,
 public.lat_assign_availability,public.lat_assign_qualifications,public.lat_assignments,public.lat_auto_settings,public.lat_auto_route_rules,public.lat_auto_days,
 public.lat_auto_occurrences,public.lat_late_dispatches,public.lat_assignment_declines,public.lat_programme_cancellations in share row exclusive mode nowait;
 if not public.lat_assign_direction() then raise exception 'DIRECTION_SEULEMENT' using errcode='42501';end if;
 q:=public.lat_reprogram_quote((p_expected->>'day')::date,p_expected->>'flight',(p_expected->>'cancelled_at')::timestamptz,(p_expected->>'requested_dep')::timestamptz);
 if q is distinct from p_expected then raise exception 'APERCU_MODIFIE_RECALCULER' using errcode='40001';end if;
 select * into h from public.lat_programme_cancellations x where x.departure_date=d and x.flight_number=q->>'flight' and x.cancelled_at=(q->>'cancelled_at')::timestamptz and x.reprogrammed_at is null;
 if not found then raise exception 'ARCHIVE_MODIFIEE' using errcode='40001';end if;
 e:=q->'candidate';
 -- Explicit requesting pilot consents to this exact new assignment. Keep the
 -- previous own refusal in the private audit before removing only that refusal.
 select to_jsonb(x) into decline from public.lat_assignment_declines x where x.departure_date=d and x.flight_number=h.flight_number and x.pilot_id=me;
 delete from public.lat_assignment_declines x where x.departure_date=d and x.flight_number=h.flight_number and x.pilot_id=me;
 insert into public.lat_auto_occurrences(departure_date,flight_number,departure,arrival,dep_at,arr_at,occupied_from,occupied_until,aircraft_type,source_type,source_at,rule_at,reg,initial_location,initial_state_at,block_min,turn_min,rotation_order)
 values(d,e->>'flight',e->>'departure',e->>'arrival',(e->>'dep_at')::timestamptz,(e->>'arr_at')::timestamptz,(e->>'occupied_from')::timestamptz,(e->>'occupied_until')::timestamptz,e->>'type',e->>'source_type',(e->>'source_at')::timestamptz,(e->>'rule_at')::timestamptz,e->>'reg',e->>'initial_location',(e->>'state_at')::timestamptz,(e->>'block_min')::int,(e->>'turn_min')::int,(e->>'rotation_order')::int) returning * into occ;
 insert into public.lat_assignments(flight_number,departure_date,departure,arrival,aircraft_type,dep_at,arr_at,occupied_from,occupied_until,reg,pilot_id,availability_id,state_at,programme_at,qualification_at,state,assigned_by)
 values(e->>'flight',d,e->>'departure',e->>'arrival',e->>'type',(e->>'dep_at')::timestamptz,(e->>'arr_at')::timestamptz,(e->>'occupied_from')::timestamptz,(e->>'occupied_until')::timestamptz,e->>'reg',me,(e->>'availability_id')::bigint,(e->>'state_at')::timestamptz,(e->>'programme_at')::timestamptz,(e->>'qualification_at')::timestamptz,'planned',me)
 on conflict (flight_number,departure_date) do update set departure=excluded.departure,arrival=excluded.arrival,aircraft_type=excluded.aircraft_type,dep_at=excluded.dep_at,arr_at=excluded.arr_at,occupied_from=excluded.occupied_from,occupied_until=excluded.occupied_until,reg=excluded.reg,pilot_id=excluded.pilot_id,availability_id=excluded.availability_id,state_at=excluded.state_at,programme_at=excluded.programme_at,qualification_at=excluded.qualification_at,state='planned',assigned_by=excluded.assigned_by,assigned_at=now(),released_at=null
 where public.lat_assignments.state='released';
 if not found then raise exception 'AFFECTATION_MODIFIEE' using errcode='40001';end if;
 update public.lat_auto_days set selected_count=(select count(*) from public.lat_auto_occurrences a where a.departure_date=d),source_count=greatest(source_count,(select count(*) from public.lat_auto_occurrences a where a.departure_date=d)) where departure_date=d;
 insert into public.lat_late_dispatches(departure_date,flight_number,pilot_id,original_dep_utc) values(d,e->>'flight',me,e->>'original_dep_utc');
 update public.lat_programme_cancellations x set reprogrammed_at=now(),reprogrammed_by=me,reprogrammed_dep_at=occ.dep_at,reprogrammed_occurrence=to_jsonb(occ),previous_refusal=decline where x.departure_date=h.departure_date and x.flight_number=h.flight_number and x.cancelled_at=h.cancelled_at and x.reprogrammed_at is null;
 if not found then raise exception 'ARCHIVE_MODIFIEE' using errcode='40001';end if;
 return jsonb_build_object('status','official','flight',occ.flight_number,'reg',occ.reg,'dep_at',occ.dep_at,'arr_at',occ.arr_at);
end $$;
revoke all on function public.lat_reprogram_quote(date,text,timestamptz,timestamptz),public.lat_reprogram_confirm(jsonb) from public,anon,authenticated;
grant execute on function public.lat_reprogram_quote(date,text,timestamptz,timestamptz),public.lat_reprogram_confirm(jsonb) to authenticated;
-- Extend only the history projection, no changes to existing archived rows.
do $patch$
declare def text:=pg_get_functiondef('public.lat_replan_read()'::regprocedure);
 marker text:='''cancelled_at'',a.cancelled_at,';
 addition text:='''reprogrammed_at'',a.reprogrammed_at,''reprogrammed_dep_at'',a.reprogrammed_dep_at,';
begin
 if position(addition in def)=0 then
  if (length(def)-length(replace(def,marker,'')))/length(marker)<>1 then raise exception 'LAT_HISTORIQUE_VERSION_INATTENDUE';end if;
  execute replace(def,marker,marker||addition);
 end if;
end $patch$;
do $guard$
declare tab record; fp jsonb; fingerprints jsonb:='{}';
begin
 for tab in select c.oid,format('%I.%I',n.nspname,c.relname) fqname
 from pg_class c join pg_namespace n on n.oid=c.relnamespace
 where n.nspname='public' and c.relkind in('r','p') and c.relname in ('pilots','tracker_pilots','aircraft_state','aircraft_log','aircraft_bookings','company_flights','lat_assign_availability','lat_assign_qualifications','lat_assignments','lat_auto_settings','lat_auto_route_rules','lat_auto_days','lat_auto_occurrences','lat_crew_rosters','lat_late_dispatches','lat_parked_confirmations','lat_catalogue_archive_20261224','lat_catalogue_provenance_20261224','lat_assignment_declines','lat_programme_cancellations') order by c.oid
 loop
  execute format('select jsonb_build_array(count(*),md5(coalesce(string_agg(md5((to_jsonb(x) - ''reprogrammed_at'' - ''reprogrammed_by'' - ''reprogrammed_dep_at'' - ''reprogrammed_occurrence'' - ''previous_refusal'')::text),'''' order by md5((to_jsonb(x) - ''reprogrammed_at'' - ''reprogrammed_by'' - ''reprogrammed_dep_at'' - ''reprogrammed_occurrence'' - ''previous_refusal'')::text)),''''))) from %s x',tab.fqname) into fp;
  fingerprints:=fingerprints||jsonb_build_object(tab.fqname,fp);
 end loop;
 if fingerprints is distinct from current_setting('lat.restore_guard')::jsonb then raise exception 'LAT_DONNEES_MODIFIEES';end if;
 if has_function_privilege('authenticated','public.lat_reprogram_candidates(text,timestamptz,text,text)','EXECUTE') or has_function_privilege('anon','public.lat_reprogram_quote(date,text,timestamptz,timestamptz)','EXECUTE') or has_function_privilege('anon','public.lat_reprogram_confirm(jsonb)','EXECUTE') or not has_function_privilege('authenticated','public.lat_reprogram_confirm(jsonb)','EXECUTE') or has_table_privilege('authenticated','public.lat_programme_cancellations','SELECT') then raise exception 'LAT_PRIVILEGES_INCORRECTS';end if;
end $guard$;
notify pgrst,'reload schema';
commit;
select 'LAT_REPROGRAMMATION_MEME_JOUR_INSTALLEE_DONNEES_INCHANGEES' resultat,20 tables_controlees;
