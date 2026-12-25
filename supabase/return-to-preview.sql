begin;
-- LAT Test.41 : retrait personnel d'une affectation non préparée, sans refuser le vol.
-- Installation seule, aucun changement des données existantes.
do $guard$
declare tab record; fp jsonb; fingerprints jsonb:='{}';
begin
 for tab in select c.oid,format('%I.%I',n.nspname,c.relname) fqname
 from pg_class c join pg_namespace n on n.oid=c.relnamespace
 where n.nspname='public' and c.relkind in('r','p') and c.relname in ('pilots','tracker_pilots','aircraft_state','aircraft_log','aircraft_bookings','company_flights','lat_assign_availability','lat_assign_qualifications','lat_assignments','lat_auto_settings','lat_auto_route_rules','lat_auto_days','lat_auto_occurrences','lat_crew_rosters','lat_late_dispatches','lat_parked_confirmations','lat_catalogue_archive_20261224','lat_catalogue_provenance_20261224','lat_assignment_declines','lat_programme_cancellations','lat_flex_days','lat_assignment_decline_reconsiderations') order by c.oid
 loop
  execute 'lock table '||tab.fqname||' in share mode nowait';
  execute format('select jsonb_build_array(count(*),md5(coalesce(string_agg(md5(to_jsonb(x)::text),'''' order by md5(to_jsonb(x)::text)),''''))) from %s x',tab.fqname) into fp;
  fingerprints:=fingerprints||jsonb_build_object(tab.fqname,fp);
 end loop;
 if (select count(*) from jsonb_object_keys(fingerprints))<>22 or to_regprocedure('public.lat_flex_rest_for(uuid,date)') is null or to_regprocedure('public.lat_service_reconsider_preview()') is null then raise exception 'LAT_TEST40_ET_DISPONIBILITE_24H_REQUIS';end if;
 perform set_config('lat.return_preview_guard',fingerprints::text,true);
end $guard$;
create or replace function public.lat_service_return_to_preview(p_flight text,p_day date,p_reg text,p_dep timestamptz,p_arr timestamptz,p_from text,p_to text,p_type text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); a public.lat_assignments; r public.lat_assignment_declines; result jsonb;
begin
 if not public.lat_assign_actor(me) then raise exception 'PILOTE_NON_AUTORISE' using errcode='42501';end if;
 if current_setting('transaction_isolation')<>'read committed' then raise exception 'ISOLATION_NON_SUPPORTEE' using errcode='40001';end if;
 lock table public.aircraft_log,public.aircraft_bookings,public.lat_assignments,public.lat_assignment_declines,public.lat_assignment_decline_reconsiderations in share row exclusive mode nowait;
 select * into a from public.lat_assignments x where x.flight_number=p_flight and x.departure_date=p_day and x.pilot_id=me and x.reg=p_reg and x.dep_at=p_dep and x.arr_at=p_arr and x.departure=p_from and x.arrival=p_to and x.aircraft_type=p_type;
 if not found then return jsonb_build_object('status','not_confirmed');end if;
 if a.state='released' then return jsonb_build_object('status','already_released');end if;
 if exists(select 1 from public.lat_assignment_declines d where d.pilot_id=me and d.flight_number=p_flight and d.departure_date=p_day) then raise exception 'REFUS_EXISTANT' using errcode='40001';end if;
 -- Existing authenticated exact release checks protect future start, reports,
 -- ownership and bookings; null booking means no booking can be removed.
 result:=public.lat_assign_release_own(p_flight,p_day,p_reg,p_dep,p_arr,p_from,p_to,p_type,null);
 if result->>'status' is distinct from 'released' then return result;end if;
 select * into strict r from public.lat_assignment_declines d where d.pilot_id=me and d.flight_number=p_flight and d.departure_date=p_day;
 insert into public.lat_assignment_decline_reconsiderations(flight_number,departure_date,pilot_id,previous_refusal)
 values(r.flight_number,r.departure_date,me,to_jsonb(r)||jsonb_build_object('reason','retour_previsionnel_sans_refus'));
 delete from public.lat_assignment_declines d where d.pilot_id=me and d.flight_number=p_flight and d.departure_date=p_day and d.declined_at=r.declined_at;
 if not found then raise exception 'REFUS_MODIFIE' using errcode='40001';end if;
 return jsonb_build_object('status','released','booking_released',false,'preview_eligible',true);
end $$;
revoke all on function public.lat_service_return_to_preview(text,date,text,timestamptz,timestamptz,text,text,text) from public,anon,authenticated;
grant execute on function public.lat_service_return_to_preview(text,date,text,timestamptz,timestamptz,text,text,text) to authenticated;
notify pgrst,'reload schema';
do $guard$
declare tab record; fp jsonb; fingerprints jsonb:='{}';
begin
 for tab in select c.oid,format('%I.%I',n.nspname,c.relname) fqname
 from pg_class c join pg_namespace n on n.oid=c.relnamespace
 where n.nspname='public' and c.relkind in('r','p') and c.relname in ('pilots','tracker_pilots','aircraft_state','aircraft_log','aircraft_bookings','company_flights','lat_assign_availability','lat_assign_qualifications','lat_assignments','lat_auto_settings','lat_auto_route_rules','lat_auto_days','lat_auto_occurrences','lat_crew_rosters','lat_late_dispatches','lat_parked_confirmations','lat_catalogue_archive_20261224','lat_catalogue_provenance_20261224','lat_assignment_declines','lat_programme_cancellations','lat_flex_days','lat_assignment_decline_reconsiderations') order by c.oid
 loop
  execute format('select jsonb_build_array(count(*),md5(coalesce(string_agg(md5(to_jsonb(x)::text),'''' order by md5(to_jsonb(x)::text)),''''))) from %s x',tab.fqname) into fp;
  fingerprints:=fingerprints||jsonb_build_object(tab.fqname,fp);
 end loop;
 if fingerprints is distinct from current_setting('lat.return_preview_guard')::jsonb then raise exception 'LAT_RETOUR_PREVISIONNEL_DONNEES_MODIFIEES';end if;
 if has_function_privilege('anon','public.lat_service_return_to_preview(text,date,text,timestamptz,timestamptz,text,text,text)','EXECUTE') or not has_function_privilege('authenticated','public.lat_service_return_to_preview(text,date,text,timestamptz,timestamptz,text,text,text)','EXECUTE') then raise exception 'LAT_RETOUR_PREVISIONNEL_PRIVILEGES';end if;
end $guard$;
select 'LAT_RETOUR_PREVISIONNEL_INSTALLE_DONNEES_INCHANGEES' resultat,22 tables_controlees;
commit;
