-- LAT | Nettoyage réversible du catalogue de vols. Ne supprime aucun vol effectué, programme officiel, affectation ou réservation.
-- Exécuter UNE SEULE FOIS, après avoir décidé de reconstruire le catalogue.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='90s';
LOCK TABLE public.pilots,public.tracker_pilots,public.aircraft_state,public.aircraft_log,public.aircraft_bookings,public.company_flights,public.lat_assign_availability,public.lat_assign_qualifications,public.lat_assignments,public.lat_auto_settings,public.lat_auto_route_rules,public.lat_auto_days,public.lat_auto_occurrences,public.lat_crew_rosters,public.lat_late_dispatches,public.lat_parked_confirmations IN SHARE MODE NOWAIT;
SELECT set_config('lat.catalogue_reset_guard',(jsonb_build_object('pilots',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.pilots x),'tracker_pilots',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.tracker_pilots x),'aircraft_state',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.aircraft_state x),'aircraft_log',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.aircraft_log x),'aircraft_bookings',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.aircraft_bookings x),'lat_assign_availability',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_assign_availability x),'lat_assign_qualifications',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_assign_qualifications x),'lat_assignments',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_assignments x),'lat_auto_settings',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_auto_settings x),'lat_auto_route_rules',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_auto_route_rules x),'lat_auto_days',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_auto_days x),'lat_auto_occurrences',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_auto_occurrences x),'lat_crew_rosters',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_crew_rosters x),'lat_late_dispatches',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_late_dispatches x),'lat_parked_confirmations',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_parked_confirmations x)))::text,true);
-- Archive catalogue and the exact already-official source references before clearing.
DO $$ BEGIN
 IF to_regclass('public.lat_catalogue_archive_20261224') IS NOT NULL OR to_regclass('public.lat_catalogue_provenance_20261224') IS NOT NULL THEN
  RAISE EXCEPTION 'LAT_CATALOGUE_DEJA_ARCHIVE_NE_PAS_RELANCER';
 END IF;
 IF EXISTS(select 1 from pg_constraint where contype='f' and confrelid='public.company_flights'::regclass) THEN
  RAISE EXCEPTION 'LAT_REFERENCE_CATALOGUE_INATTENDUE';
 END IF;
 IF EXISTS(select 1 from pg_trigger where tgrelid='public.company_flights'::regclass and not tgisinternal and (tgtype::integer & 8)=8) THEN
  RAISE EXCEPTION 'LAT_DECLENCHEUR_SUPPRESSION_INATTENDU';
 END IF;
END $$;
CREATE TABLE public.lat_catalogue_archive_20261224 AS TABLE public.company_flights;
ALTER TABLE public.lat_catalogue_archive_20261224 ADD PRIMARY KEY(number);
ALTER TABLE public.lat_catalogue_archive_20261224 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lat_catalogue_archive_20261224 FROM public,anon,authenticated;
-- An exact private copy, including all original timestamps, is retained.
DO $$ BEGIN
 IF EXISTS(select 1 from (select * from public.company_flights except all select * from public.lat_catalogue_archive_20261224) a)
 OR EXISTS(select 1 from (select * from public.lat_catalogue_archive_20261224 except all select * from public.company_flights) a)
 THEN RAISE EXCEPTION 'LAT_ARCHIVE_INCOMPLETE'; END IF;
END $$;
-- Record which immutable dated occurrences were valid before the reset.
-- Only these committed records may use their archived template as provenance;
-- future forecasts use company_flights exclusively and cannot use archived routes.
SELECT set_config('lat.catalogue_source_guard',coalesce((select jsonb_agg(jsonb_build_array(o.departure_date,o.flight_number,public.lat_auto_source_valid(o)) order by o.departure_date,o.flight_number) from public.lat_auto_occurrences o),'[]'::jsonb)::text,true);
CREATE TABLE public.lat_catalogue_provenance_20261224 AS
 SELECT departure_date,flight_number,source_at,rule_at,reg,departure,arrival
 FROM public.lat_auto_occurrences o WHERE public.lat_auto_source_valid(o);
ALTER TABLE public.lat_catalogue_provenance_20261224 ADD PRIMARY KEY(departure_date,flight_number);
ALTER TABLE public.lat_catalogue_provenance_20261224 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lat_catalogue_provenance_20261224 FROM public,anon,authenticated;
CREATE OR REPLACE FUNCTION public.lat_auto_source_valid(a public.lat_auto_occurrences) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(
  SELECT 1 FROM public.lat_auto_route_rules r
  WHERE r.departure=a.departure AND r.arrival=a.arrival AND r.aircraft_type=a.aircraft_type AND r.active AND r.updated_at=a.rule_at
    AND (
      EXISTS(SELECT 1 FROM public.company_flights f WHERE f.number=a.flight_number AND f.active AND f.updated_at=a.source_at
       AND f.dep_airport=a.departure AND f.arr_airport=a.arrival AND extract(isodow from a.departure_date)::smallint=any(f.days))
      OR EXISTS(SELECT 1 FROM public.lat_catalogue_archive_20261224 f
       JOIN public.lat_catalogue_provenance_20261224 p ON p.flight_number=f.number AND p.source_at=f.updated_at
       WHERE p.departure_date=a.departure_date AND p.flight_number=a.flight_number AND p.source_at=a.source_at
        AND p.rule_at=a.rule_at AND p.reg=a.reg AND p.departure=a.departure AND p.arrival=a.arrival
        AND f.active AND f.dep_airport=a.departure AND f.arr_airport=a.arrival AND extract(isodow from a.departure_date)::smallint=any(f.days))
    )
 )
$$;
REVOKE ALL ON FUNCTION public.lat_auto_source_valid(public.lat_auto_occurrences) FROM public,anon,authenticated;
-- A legacy manual assignment with no dated official occurrence cannot be
-- detached from its original template. Keep that exceptional row unchanged.
DELETE FROM public.company_flights f
 WHERE NOT EXISTS(select 1 from public.lat_assignments a where a.flight_number=f.number
  AND NOT EXISTS(select 1 from public.lat_auto_occurrences o where o.flight_number=a.flight_number AND o.departure_date=a.departure_date));
DO $$ DECLARE c record; n int; BEGIN
 SELECT count(*) INTO n FROM pg_constraint WHERE conrelid='public.company_flights'::regclass
  AND contype='c' AND pg_get_constraintdef(oid) LIKE '%aircraft_type%';
 IF n<>1 THEN RAISE EXCEPTION 'LAT_CONTRAINTE_MODELE_INATTENDUE'; END IF;
 FOR c IN select conname from pg_constraint where conrelid='public.company_flights'::regclass
  AND contype='c' AND pg_get_constraintdef(oid) like '%aircraft_type%'
 LOOP
  EXECUTE format('ALTER TABLE public.company_flights DROP CONSTRAINT %I',c.conname);
 END LOOP;
 ALTER TABLE public.company_flights ADD CONSTRAINT company_flights_aircraft_type_check
 CHECK (aircraft_type IN ('A319','A320','A321','A359','B738','B38M','B77W'));
 IF EXISTS(select 1 from public.lat_catalogue_archive_20261224 a
 WHERE exists(select 1 from public.lat_assignments x where x.flight_number=a.number
  AND NOT EXISTS(select 1 from public.lat_auto_occurrences o where o.flight_number=x.flight_number AND o.departure_date=x.departure_date))
 AND NOT EXISTS(select 1 from public.company_flights f where f.number=a.number AND to_jsonb(f)=to_jsonb(a)))
 THEN RAISE EXCEPTION 'LAT_SOURCE_OFFICIELLE_MODIFIEE'; END IF;
 IF EXISTS(select 1 from public.company_flights f where not exists(select 1 from public.lat_catalogue_archive_20261224 a where a.number=f.number and to_jsonb(f)=to_jsonb(a)))
 THEN RAISE EXCEPTION 'LAT_LIGNE_CATALOGUE_MODIFIEE'; END IF;
 IF current_setting('lat.catalogue_source_guard')::jsonb IS DISTINCT FROM coalesce((select jsonb_agg(jsonb_build_array(o.departure_date,o.flight_number,public.lat_auto_source_valid(o)) order by o.departure_date,o.flight_number) from public.lat_auto_occurrences o),'[]'::jsonb) THEN RAISE EXCEPTION 'LAT_VALIDITE_OFFICIELLE_MODIFIEE';END IF;
 IF has_table_privilege('authenticated','public.lat_catalogue_provenance_20261224','SELECT') OR has_table_privilege('anon','public.lat_catalogue_provenance_20261224','SELECT') OR has_table_privilege('authenticated','public.lat_catalogue_archive_20261224','SELECT') OR has_table_privilege('anon','public.lat_catalogue_archive_20261224','SELECT') THEN RAISE EXCEPTION 'LAT_ARCHIVE_ACCESSIBLE';END IF;
END $$;
DO $$ BEGIN
 IF current_setting('lat.catalogue_reset_guard')::jsonb IS DISTINCT FROM (jsonb_build_object('pilots',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.pilots x),'tracker_pilots',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.tracker_pilots x),'aircraft_state',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.aircraft_state x),'aircraft_log',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.aircraft_log x),'aircraft_bookings',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.aircraft_bookings x),'lat_assign_availability',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_assign_availability x),'lat_assign_qualifications',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_assign_qualifications x),'lat_assignments',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_assignments x),'lat_auto_settings',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_auto_settings x),'lat_auto_route_rules',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_auto_route_rules x),'lat_auto_days',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_auto_days x),'lat_auto_occurrences',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_auto_occurrences x),'lat_crew_rosters',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_crew_rosters x),'lat_late_dispatches',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_late_dispatches x),'lat_parked_confirmations',(select jsonb_build_array(count(*),md5(coalesce(string_agg(to_jsonb(x)::text,E'\n' order by to_jsonb(x)::text),''))) from public.lat_parked_confirmations x))) THEN RAISE EXCEPTION 'LAT_CATALOGUE_EXISTING_DATA_CHANGED'; END IF;
 IF EXISTS(SELECT 1 FROM unnest(ARRAY['public.lat_late_service_log(public.lat_assignments)','public.lat_late_service_position(public.lat_assignments,public.aircraft_state)','public.lat_late_service_idle(public.aircraft_state,public.lat_assignments)','public.lat_roster_origin(public.lat_assign_availability,text,text,date,timestamptz)']) f WHERE has_function_privilege('authenticated',f,'EXECUTE') OR has_function_privilege('anon',f,'EXECUTE')) THEN RAISE EXCEPTION 'LAT_CATALOGUE_HELPER_PRIVILEGE'; END IF;
 IF EXISTS(SELECT 1 FROM unnest(ARRAY['public.lat_late_preview(text,timestamptz)','public.lat_late_confirm(text,timestamptz,jsonb)','public.lat_roster_preview(date,date)','public.lat_roster_publish(date,date,jsonb)','public.lat_roster_read_direction()','public.lat_late_confirm_parked(text,text,timestamptz)']) f WHERE NOT has_function_privilege('authenticated',f,'EXECUTE') OR has_function_privilege('anon',f,'EXECUTE')) THEN RAISE EXCEPTION 'LAT_CATALOGUE_RPC_PRIVILEGE'; END IF;
 IF (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname IN ('lat_late_dispatches','lat_parked_confirmations','lat_crew_rosters') AND c.relrowsecurity)<>3 THEN RAISE EXCEPTION 'LAT_CATALOGUE_RLS'; END IF;
END $$;
NOTIFY pgrst,'reload schema';
COMMIT;
SELECT 'LAT_CATALOGUE_ARCHIVE_ET_NETTOYE' AS resultat,
 (SELECT count(*) FROM public.lat_catalogue_archive_20261224) AS archive,
 (SELECT count(*) FROM public.lat_catalogue_archive_20261224)-(SELECT count(*) FROM public.company_flights) AS supprimes,
 (SELECT count(*) FROM public.company_flights) AS conserves_affectations_manuelles,
 7 AS modeles_autorises,15 AS autres_tables_controlees;
