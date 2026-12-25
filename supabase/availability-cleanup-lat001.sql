-- Les Ailes Tricolores - suppression définitive des seules disponibilités inutilisées de LAT001.
-- Les affectations (même retirées), les avions, les vols, les réservations, les journées 24 h
-- et les créneaux actifs non terminés sont protégés. Aucun changement de programme/Discord.
-- L'exécution du fichier autorise une première purge et sa répétition toutes les 15 minutes.
begin;
do $guard$
declare tab record; fp jsonb; fingerprints jsonb:='{}'; actor uuid;
begin
 if to_regclass('public.lat_assign_availability') is null or to_regclass('public.lat_assignments') is null or to_regclass('public.lat_crew_rosters') is null or to_regclass('public.lat_flex_days') is null or to_regclass('cron.job') is null then raise exception 'LAT_MODULES_REQUIS';end if;
 select t.pilot_id into strict actor from public.tracker_pilots t where public.lat_assign_matricule(t.pilot_id)='LAT001' and public.lat_assign_actor(t.pilot_id);
 perform set_config('lat.cleanup.actor',actor::text,true);
 for tab in select c.oid,format('%I.%I',n.nspname,c.relname) fqname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in('r','p') and c.relname in ('pilots','tracker_pilots','aircraft_state','aircraft_log','aircraft_bookings','company_flights','lat_assign_qualifications','lat_assignments','lat_auto_settings','lat_auto_route_rules','lat_auto_days','lat_auto_occurrences','lat_crew_rosters','lat_late_dispatches','lat_parked_confirmations','lat_catalogue_archive_20261224','lat_catalogue_provenance_20261224','lat_assignment_declines','lat_programme_cancellations','lat_flex_days','lat_assignment_decline_reconsiderations','discord_webhooks','discord_planning_msgs','discord_planning_state','discord_planning_queue','lat_discord_airborne') order by c.oid
 loop execute 'lock table '||tab.fqname||' in share mode nowait'; execute format('select jsonb_build_array(count(*),md5(coalesce(string_agg(md5(to_jsonb(x)::text),'''' order by md5(to_jsonb(x)::text)),''''))) from %s x',tab.fqname) into fp; fingerprints:=fingerprints||jsonb_build_object(tab.fqname,fp);end loop;
 if (select count(*) from jsonb_object_keys(fingerprints)) <>26 then raise exception 'LAT_TABLES_REQUISES_ABSENTES';end if;
 perform set_config('lat.cleanup.guard',fingerprints::text,true);
end $guard$;
create or replace function public.lat_availability_cleanup_own_unused(p_actor uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare at_now timestamptz:=now(); removed int:=0; protected int:=0; active_n int:=0; avail_id smallint; assignment_col smallint; flex_col smallint;
begin
 -- This admin-only procedure is fenced to the original owner. No pilot may call it.
 if p_actor is null or public.lat_assign_matricule(p_actor) is distinct from 'LAT001' or not public.lat_assign_actor(p_actor) then raise exception 'LAT_COMPTE_NON_CONFIRME';end if;
 lock table public.pilots,public.tracker_pilots in share mode nowait;
 lock table public.lat_assign_availability,public.lat_assignments in share row exclusive mode nowait;
 lock table public.lat_crew_rosters,public.lat_flex_days in share mode nowait;
 if public.lat_assign_matricule(p_actor) is distinct from 'LAT001' or not public.lat_assign_actor(p_actor) then raise exception 'LAT_COMPTE_NON_CONFIRME';end if;
 select attnum into strict avail_id from pg_attribute where attrelid='public.lat_assign_availability'::regclass and attname='id' and not attisdropped;
 select attnum into strict assignment_col from pg_attribute where attrelid='public.lat_assignments'::regclass and attname='availability_id' and not attisdropped;
 select attnum into strict flex_col from pg_attribute where attrelid='public.lat_flex_days'::regclass and attname='window_id' and not attisdropped;
 -- Protect both assignments (ON DELETE CASCADE) and 24h service windows (ON DELETE SET NULL).
 -- Fail closed on new references, unexpected DELETE triggers/rules or other schema changes.
 if not exists(select 1 from pg_constraint c where c.contype='f' and c.confrelid='public.lat_assign_availability'::regclass and c.conrelid='public.lat_assignments'::regclass and c.conkey=array[assignment_col]::smallint[] and c.confkey=array[avail_id]::smallint[])
 or not exists(select 1 from pg_constraint c where c.contype='f' and c.confrelid='public.lat_assign_availability'::regclass and c.conrelid='public.lat_flex_days'::regclass and c.conkey=array[flex_col]::smallint[] and c.confkey=array[avail_id]::smallint[])
 or exists(select 1 from pg_constraint c where c.contype='f' and c.confrelid='public.lat_assign_availability'::regclass and not(c.confkey=array[avail_id]::smallint[] and ((c.conrelid='public.lat_assignments'::regclass and c.conkey=array[assignment_col]::smallint[]) or (c.conrelid='public.lat_flex_days'::regclass and c.conkey=array[flex_col]::smallint[]))))
 or exists(select 1 from pg_trigger where tgrelid='public.lat_assign_availability'::regclass and not tgisinternal and tgenabled<>'D' and (tgtype::int & 8)<>0)
 or exists(select 1 from pg_rewrite where ev_class='public.lat_assign_availability'::regclass and ev_type='4' and ev_enabled<>'D')
 or exists(select 1 from pg_attribute a join pg_class c on c.oid=a.attrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','p') and a.attname='availability_id' and not a.attisdropped and c.oid<>'public.lat_assignments'::regclass)
 then raise exception 'LAT_DEPENDANCES_A_VERIFIER';end if;
 select count(*) into active_n from public.lat_assign_availability a where a.pilot_id=p_actor and a.active and a.ends_at>at_now;
 with eligible as (
  select a.id from public.lat_assign_availability a
  where a.pilot_id=p_actor and (not a.active or a.ends_at<=at_now)
  and not exists(select 1 from public.lat_assignments b where b.availability_id=a.id)
  and not exists(select 1 from public.lat_flex_days f where f.window_id=a.id)
  -- Published roster rows normally have no slot ID. Keep any explicitly linked ID,
  -- and active elapsed slots that still justify a recorded manual roster service.
  and not exists(select 1 from public.lat_crew_rosters r cross join lateral jsonb_array_elements(r.rows) v
   where v->>'pilot'='LAT001' and (v->>'availability_id'=a.id::text or
   (a.active and coalesce(v->>'flex_day','false')<>'true'
    and (v->>'presentation')::timestamptz>=a.starts_at and (v->>'release_at')::timestamptz<=a.ends_at)))
 )
 delete from public.lat_assign_availability a using eligible e where a.id=e.id and a.pilot_id=p_actor;
 get diagnostics removed=row_count;
 select count(*) into protected from public.lat_assign_availability a where a.pilot_id=p_actor and (not a.active or a.ends_at<=at_now);
 return jsonb_build_object('supprimees',removed,'protegees_car_utilisees',protected,'actives_conservees',active_n);
end $$;
revoke all on function public.lat_availability_cleanup_own_unused(uuid) from public,anon,authenticated;
do $install$
declare actor uuid:=current_setting('lat.cleanup.actor')::uuid; cmd text; result jsonb;
begin
 cmd:=format('select public.lat_availability_cleanup_own_unused(%L::uuid)',actor::text);
 if exists(select 1 from cron.job where jobname='lat-cleanup-availability-lat001' and (not active or schedule<>'*/15 * * * *' or command<>cmd or username<>current_user)) then raise exception 'LAT_TACHE_EXISTANTE_DIFFERENTE';end if;
 if not exists(select 1 from cron.job where jobname='lat-cleanup-availability-lat001') then perform cron.schedule('lat-cleanup-availability-lat001','*/15 * * * *',cmd);end if;
 result:=public.lat_availability_cleanup_own_unused(actor);
 perform set_config('lat.cleanup.result',result::text,true);
end $install$;
do $verify$
declare tab record; fp jsonb; fingerprints jsonb:='{}';
begin
 for tab in select c.oid,format('%I.%I',n.nspname,c.relname) fqname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in('r','p') and c.relname in ('pilots','tracker_pilots','aircraft_state','aircraft_log','aircraft_bookings','company_flights','lat_assign_qualifications','lat_assignments','lat_auto_settings','lat_auto_route_rules','lat_auto_days','lat_auto_occurrences','lat_crew_rosters','lat_late_dispatches','lat_parked_confirmations','lat_catalogue_archive_20261224','lat_catalogue_provenance_20261224','lat_assignment_declines','lat_programme_cancellations','lat_flex_days','lat_assignment_decline_reconsiderations','discord_webhooks','discord_planning_msgs','discord_planning_state','discord_planning_queue','lat_discord_airborne') order by c.oid
 loop  execute format('select jsonb_build_array(count(*),md5(coalesce(string_agg(md5(to_jsonb(x)::text),'''' order by md5(to_jsonb(x)::text)),''''))) from %s x',tab.fqname) into fp; fingerprints:=fingerprints||jsonb_build_object(tab.fqname,fp);end loop;
 if fingerprints is distinct from current_setting('lat.cleanup.guard')::jsonb then raise exception 'LAT_DONNEES_NON_CIBLEES_MODIFIEES';end if;
 if has_function_privilege('authenticated','public.lat_availability_cleanup_own_unused(uuid)','EXECUTE') or has_function_privilege('anon','public.lat_availability_cleanup_own_unused(uuid)','EXECUTE') then raise exception 'LAT_AUTORISATIONS_INCORRECTES';end if;
end $verify$;
select 'LAT_DISPONIBILITES_INUTILISEES_SUPPRIMEES' resultat,
 (current_setting('lat.cleanup.result')::jsonb->>'supprimees')::int supprimees,
 (current_setting('lat.cleanup.result')::jsonb->>'protegees_car_utilisees')::int protegees,
 (current_setting('lat.cleanup.result')::jsonb->>'actives_conservees')::int actives_conservees,
 (select count(*) from jsonb_object_keys(current_setting('lat.cleanup.guard')::jsonb)) autres_tables_controlees;
commit;
