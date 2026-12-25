-- LAT / simulation : réexamen automatique de rotations officielles échues sans pilote.
-- Installation uniquement : aucune réservation, affectation, rotation ou position modifiée.
-- Au prochain calcul 24h vide seulement, le moteur vérifie une rotation non prise, tente
-- le recalcul dans une sous-transaction et archive les anciennes lignes uniquement si
-- un nouveau secteur compatible existe. Aucun vol inventé ni déplacement d'avion.
begin;
do $guard$
declare tab record; f jsonb; fingerprints jsonb:='{}'; def text;
begin
 if to_regprocedure('public.lat_flex_prepare_today()') is null or to_regprocedure('public.lat_service_rotation_today()') is null or
 to_regprocedure('public.lat_replan_company_logged(public.lat_auto_occurrences)') is null or to_regclass('public.lat_discord_airborne') is null then raise exception 'LAT_MODULES_REQUIS';end if;
 for tab in select c.oid,format('%I.%I',n.nspname,c.relname) fqname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in('r','p') and c.relname in ('pilots','tracker_pilots','aircraft_state','aircraft_log','aircraft_bookings','company_flights','lat_assign_availability','lat_assign_qualifications','lat_assignments','lat_auto_settings','lat_auto_route_rules','lat_auto_days','lat_auto_occurrences','lat_crew_rosters','lat_late_dispatches','lat_parked_confirmations','lat_catalogue_archive_20261224','lat_catalogue_provenance_20261224','lat_assignment_declines','lat_programme_cancellations','lat_flex_days','lat_assignment_decline_reconsiderations','discord_webhooks','discord_planning_msgs','discord_planning_state','discord_planning_queue','lat_discord_airborne') order by c.oid
 loop execute 'lock table '||tab.fqname||' in share mode nowait'; execute format('select jsonb_build_array(count(*),md5(coalesce(string_agg(md5(to_jsonb(x)::text),'''' order by md5(to_jsonb(x)::text)),''''))) from %s x',tab.fqname) into f; fingerprints:=fingerprints||jsonb_build_object(tab.fqname,f);end loop;
 if (select count(*) from jsonb_object_keys(fingerprints))<>27 then raise exception 'LAT_TABLES_REQUISES_ABSENTES';end if;
 perform set_config('lat.dispatch_missed_guard',fingerprints::text,true);
 -- Keep the exact existing flexible-day calculator as a private primitive, never rewrite its logic.
 if to_regprocedure('public.lat_flex_prepare_once_today()') is null then
  def:=pg_get_functiondef('public.lat_flex_prepare_today()'::regprocedure);
  if position('lat_service_rotation_today()' in def)=0 or position('No candidate or protected overlap' in def)=0 or position('FUNCTION public.lat_flex_prepare_today()' in def)=0 then raise exception 'LAT_FLEX_VERSION_INATTENDUE';end if;
  execute replace(def,'FUNCTION public.lat_flex_prepare_today()','FUNCTION public.lat_flex_prepare_once_today()');
 else
  if position('lat_dispatch_missed_chain' in pg_get_functiondef('public.lat_flex_prepare_today()'::regprocedure))=0 then raise exception 'LAT_FLEX_VERSION_INATTENDUE';end if;
 end if;
 perform set_config('lat.dispatch_base_hash',md5(pg_get_functiondef('public.lat_flex_prepare_once_today()'::regprocedure)),true);
end $guard$;
revoke all on function public.lat_flex_prepare_once_today() from public,anon,authenticated;

create or replace function public.lat_dispatch_missed_chain(p_reg text,p_origin text) returns integer
language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); d date:=(now() at time zone 'UTC')::date; s public.aircraft_state; first_o public.lat_auto_occurrences; o public.lat_auto_occurrences;
 expected_origin text; last_end timestamptz; selected jsonb:='[]'; ds jsonb; ass jsonb; e jsonb; n int:=0;
begin
 if not public.lat_assign_actor(me) or p_origin is null or p_origin!~'^[A-Z0-9]{4}$' then return 0;end if;
 -- This helper is private. The original calculator has already locked the operational
 -- tables in canonical order; these extra tables guard actual observations and archives.
 lock table public.lat_late_dispatches,public.lat_discord_airborne in share row exclusive mode nowait;
 if to_regclass('public.company_flight_log') is not null then execute 'lock table public.company_flight_log in share row exclusive mode nowait';end if;
 if not exists(select 1 from public.lat_flex_days f where f.pilot_id=me and f.day=d and f.active) then return 0;end if;
 select * into s from public.aircraft_state a where a.reg=p_reg and a.active and a.location=p_origin and a.updated_at between now()-interval '24 hours' and now()+interval '15 seconds'
  and a.condition>=60 and a.pending_maint=0 and not a.pending_hard and a.since_check between 0 and 8999;
 if not found or not exists(select 1 from public.lat_assign_qualifications q where q.pilot_id=me and q.active and q.aircraft_type=s.type) then return 0;end if;
 if exists(select 1 from public.aircraft_bookings b where b.reg=s.reg and b.until>now())
 or exists(select 1 from public.lat_assignments a where a.reg=s.reg and a.state='planned' and (a.occupied_until>now() or a.arr_at>=s.updated_at))
 or exists(select 1 from public.lat_discord_airborne h where h.reg=s.reg and h.seen_at>=now()-interval '3 minutes') then return 0;end if;
 select x.* into first_o from public.lat_auto_occurrences x where x.reg=s.reg and (x.occupied_until>now() or x.arr_at>=s.updated_at) order by x.dep_at,x.flight_number limit 1;
 -- A dated scheduled arrival has passed, plus at least 45 minutes since departure,
 -- but we do NOT infer an arrival. Location stays at its last recorded origin.
 if not found or first_o.departure<>s.location or first_o.departure_date>d or first_o.arr_at>now() or first_o.dep_at>now()-interval '45 minutes' then return 0;end if;
 if exists(select 1 from public.aircraft_log l where l.reg=s.reg and l.kind='vol' and l.at>=first_o.occupied_from-interval '2 hours') then return 0;end if;
 expected_origin:=s.location; last_end:=null;
 for o in select x.* from public.lat_auto_occurrences x where x.reg=s.reg and (x.occupied_until>now() or x.arr_at>=s.updated_at) order by x.dep_at,x.flight_number
 loop
  -- Preserve the next independently possible future departure from the actual
  -- airport, and all later or future-day flights. The original calculator may take it.
  if o.departure_date>d or (o.dep_at>now() and o.departure=s.location) then exit;end if;
  -- The only downstream flights we release are turns of the same stranded chain.
  if o.departure<>expected_origin or (last_end is not null and o.dep_at<last_end) or o.aircraft_type<>s.type then return 0;end if;
  if exists(select 1 from public.lat_assignments a where a.departure_date=o.departure_date and a.flight_number=o.flight_number and a.state='planned')
   or exists(select 1 from public.lat_discord_airborne h where h.reg=o.reg and h.departure_date=o.departure_date and h.flight_number=o.flight_number and h.dep_at=o.dep_at)
   or public.lat_replan_company_logged(o)
   or exists(select 1 from public.aircraft_log l where l.reg=o.reg and l.kind='vol' and l.at>=o.occupied_from-interval '2 hours'
    and ((l.dep=o.departure and l.arr=o.arrival) or regexp_replace(upper(btrim(l.callsign)),'^LAT0+','LAT')=regexp_replace(o.flight_number,'^LAT0+','LAT')))
   or exists(select 1 from public.lat_programme_cancellations c where c.departure_date=o.departure_date and c.flight_number=o.flight_number and c.reprogrammed_at is null)
   then return 0;end if;
  selected:=selected||jsonb_build_array(jsonb_build_object('date',o.departure_date,'flight',o.flight_number));
  expected_origin:=o.arrival;last_end:=o.occupied_until;
 end loop;
 if jsonb_array_length(selected)=0 then return 0;end if;
 -- Do not silently cascade into a new relation.
 if exists(select 1 from pg_constraint c where c.contype='f' and c.confrelid='public.lat_auto_occurrences'::regclass and c.conrelid<>'public.lat_late_dispatches'::regclass) then raise exception 'LAT_DEPENDANCES_PROGRAMME_A_VERIFIER';end if;
 for e in select value from jsonb_array_elements(selected) loop
  select * into strict o from public.lat_auto_occurrences a where a.departure_date=(e->>'date')::date and a.flight_number=e->>'flight' and a.reg=s.reg;
  select to_jsonb(x) into ds from public.lat_late_dispatches x where x.departure_date=o.departure_date and x.flight_number=o.flight_number;
  select to_jsonb(x) into ass from public.lat_assignments x where x.departure_date=o.departure_date and x.flight_number=o.flight_number;
  -- NULL cancelled_by denotes automatic dispatch, not a fictional pilot attestation.
  insert into public.lat_programme_cancellations(departure_date,flight_number,reg,cancelled_by,reason,occurrence,dispatch,assignment,aircraft_snapshot)
   values(o.departure_date,o.flight_number,o.reg,null,case when o.dep_at>now() then 'future' else 'unflown' end,to_jsonb(o),ds,ass,to_jsonb(s));
  delete from public.lat_late_dispatches x where x.departure_date=o.departure_date and x.flight_number=o.flight_number;
  delete from public.lat_auto_occurrences x where x.departure_date=o.departure_date and x.flight_number=o.flight_number and x.reg=s.reg;
  if not found then raise exception 'LAT_OCCURRENCE_MODIFIEE' using errcode='40001';end if;
  update public.lat_auto_days x set selected_count=(select count(*) from public.lat_auto_occurrences z where z.departure_date=o.departure_date) where x.departure_date=o.departure_date;
  n:=n+1;
 end loop;
 return n;
end $$;
revoke all on function public.lat_dispatch_missed_chain(text,text) from public,anon,authenticated;

create or replace function public.lat_flex_prepare_today() returns jsonb
language plpgsql security definer set search_path='' as $$
declare original jsonb; trial jsonb; quote jsonb; d date:=(now() at time zone 'UTC')::date; me uuid:=auth.uid(); origin text; x record; n int;
begin
 original:=public.lat_flex_prepare_once_today();
 if original->>'status'<>'empty' or original->'rest'->>'status'<>'ready' then return original;end if;
 -- Only the automatic 24h workflow, and only after the normal safe forecast failed.
 select coalesce(nullif(original->'rest'->>'airport',''),f.base) into origin from public.lat_flex_days f where f.pilot_id=me and f.day=d and f.active;
 if origin is null or origin!~'^[A-Z0-9]{4}$' or exists(select 1 from public.aircraft_bookings b where b.user_id=me and b.until>now()) then return original;end if;
 for x in select a.reg from public.aircraft_state a join public.lat_assign_qualifications q on q.pilot_id=me and q.active and q.aircraft_type=a.type
  where a.active and a.location=origin and a.updated_at>=now()-interval '24 hours'
  order by a.updated_at desc,a.reg limit 16
 loop
  begin
   n:=public.lat_dispatch_missed_chain(x.reg,origin);
   if n<=0 then raise no_data_found;end if;
   trial:=public.lat_flex_prepare_once_today();
   if trial->>'status'<>'ready' then raise no_data_found;end if;
   quote:=public.lat_service_rotation_today();
   if quote->>'status'<>'ready' or quote->'candidate'->>'reg' is distinct from x.reg or quote->'candidate'->>'availability_id' is distinct from trial->>'window_id' then raise no_data_found;end if;
   return trial||jsonb_build_object('dispatch_reexamined',n,'dispatch_reg',x.reg);
  exception when no_data_found or lock_not_available then
   -- All tentative cancellations, counts and new duty windows for this aircraft roll back.
   null;
  end;
 end loop;
 return original;
end $$;
revoke all on function public.lat_flex_prepare_today() from public,anon,authenticated;
grant execute on function public.lat_flex_prepare_today() to authenticated;
do $verify$
declare tab record; f jsonb; fingerprints jsonb:='{}';
begin
 for tab in select c.oid,format('%I.%I',n.nspname,c.relname) fqname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in('r','p') and c.relname in ('pilots','tracker_pilots','aircraft_state','aircraft_log','aircraft_bookings','company_flights','lat_assign_availability','lat_assign_qualifications','lat_assignments','lat_auto_settings','lat_auto_route_rules','lat_auto_days','lat_auto_occurrences','lat_crew_rosters','lat_late_dispatches','lat_parked_confirmations','lat_catalogue_archive_20261224','lat_catalogue_provenance_20261224','lat_assignment_declines','lat_programme_cancellations','lat_flex_days','lat_assignment_decline_reconsiderations','discord_webhooks','discord_planning_msgs','discord_planning_state','discord_planning_queue','lat_discord_airborne') order by c.oid
 loop  execute format('select jsonb_build_array(count(*),md5(coalesce(string_agg(md5(to_jsonb(x)::text),'''' order by md5(to_jsonb(x)::text)),''''))) from %s x',tab.fqname) into f; fingerprints:=fingerprints||jsonb_build_object(tab.fqname,f);end loop;
 if fingerprints is distinct from current_setting('lat.dispatch_missed_guard')::jsonb then raise exception 'LAT_DONNEES_MODIFIEES';end if;
 if md5(pg_get_functiondef('public.lat_flex_prepare_once_today()'::regprocedure))<>current_setting('lat.dispatch_base_hash') then raise exception 'LAT_CALCUL_ORIGINAL_MODIFIE';end if;
 if has_function_privilege('authenticated','public.lat_flex_prepare_once_today()','EXECUTE') or has_function_privilege('anon','public.lat_dispatch_missed_chain(text,text)','EXECUTE') or has_function_privilege('authenticated','public.lat_dispatch_missed_chain(text,text)','EXECUTE') or not has_function_privilege('authenticated','public.lat_flex_prepare_today()','EXECUTE') then raise exception 'LAT_PRIVILEGES_INCORRECTS';end if;
end $verify$;
select 'LAT_DISPATCH_AUTOMATIQUE_INSTALLE_DONNEES_INCHANGEES' resultat,(select count(*) from jsonb_object_keys(current_setting('lat.dispatch_missed_guard')::jsonb)) tables_controlees;
commit;
