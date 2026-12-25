-- Les Ailes Tricolores : tableau des départs Discord officiel (simulation).
-- Modifie uniquement la présentation de l'embed déjà actualisé par le cron.
-- Ne crée ni webhook, ni vol, ni affectation, ni réservation. Aucun appel Discord ici.
begin;
do $guard$
declare tab record; fp jsonb; fingerprints jsonb:='{}';
begin
 if to_regprocedure('public.lat_discord_board_body(timestamptz)') is null or to_regprocedure('public.discord_planning_pump()') is null or to_regprocedure('public.lat_discord_observe(text,timestamptz,text,text,text,text)') is null then raise exception 'LAT_PLANNING_DISCORD_OFFICIEL_REQUIS';end if;
 for tab in select c.oid,format('%I.%I',n.nspname,c.relname) fqname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in('r','p') and c.relname in ('pilots','tracker_pilots','aircraft_state','aircraft_log','aircraft_bookings','company_flights','lat_assign_availability','lat_assign_qualifications','lat_assignments','lat_auto_settings','lat_auto_route_rules','lat_auto_days','lat_auto_occurrences','lat_crew_rosters','lat_late_dispatches','lat_parked_confirmations','lat_catalogue_archive_20261224','lat_catalogue_provenance_20261224','lat_assignment_declines','lat_programme_cancellations','lat_flex_days','lat_assignment_decline_reconsiderations','discord_webhooks','discord_planning_msgs','discord_planning_state','discord_planning_queue','lat_discord_airborne') order by c.oid
 loop execute 'lock table '||tab.fqname||' in share mode nowait'; execute format('select jsonb_build_array(count(*),md5(coalesce(string_agg(md5(to_jsonb(x)::text),'''' order by md5(to_jsonb(x)::text)),''''))) from %s x',tab.fqname) into fp; fingerprints:=fingerprints||jsonb_build_object(tab.fqname,fp); end loop;
 if (select count(*) from jsonb_object_keys(fingerprints)) not between 25 and 27 then raise exception 'LAT_TABLES_REQUISES_ABSENTES';end if;
 perform set_config('lat.discord_departures_guard',fingerprints::text,true);
 perform set_config('lat.discord_departures_pump',md5(pg_get_functiondef('public.discord_planning_pump()'::regprocedure)),true);
 perform set_config('lat.discord_departures_observe',md5(pg_get_functiondef('public.lat_discord_observe(text,timestamptz,text,text,text,text)'::regprocedure)),true);
end $guard$;
create or replace function public.lat_discord_board_body(p_now timestamptz) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare d date:=(p_now at time zone 'UTC')::date; r record; descr text:=''; line text; shown int:=0; total int:=0; stats text; omitted int; title text; header text; previous_night boolean:=false; current_type text; group_header text;
  planned int:=0; assigned int:=0; airborne int:=0; arrived int:=0; cancelled_n int:=0; review_n int:=0; invalid_n int:=0;
begin
 header:=format('%-6s %-7s %-8s %-9s %-4s %-10s %s','DÉP','ARR','VOL','TRAJET','TYPE','IMMAT.','ÉTAT')||E'\n'||repeat('─',57)||E'\n';
 for r in with curr as (
 select o.departure_date,o.flight_number,o.departure,o.arrival,o.dep_at,o.arr_at,o.reg,o.aircraft_type,
 case
  when exists(select 1 from public.aircraft_log l where l.reg=o.reg and l.kind='vol' and regexp_replace(upper(btrim(l.callsign)),'^LAT0+','LAT')=regexp_replace(o.flight_number,'^LAT0+','LAT') and l.dep=o.departure and l.arr=o.arrival and l.at between o.dep_at and least(p_now,o.arr_at+interval '6 hours')) then 'ARRIVÉ'
  when exists(select 1 from public.lat_discord_airborne h join public.lat_assignments a on a.departure_date=h.departure_date and a.flight_number=h.flight_number and a.dep_at=h.dep_at and a.reg=h.reg and a.pilot_id=h.pilot_id and a.state='planned' join public.aircraft_bookings b on b.reg=h.reg and b.user_id=h.pilot_id and b.kind='vol' and b.until>p_now
   where h.departure_date=o.departure_date and h.flight_number=o.flight_number and h.dep_at=o.dep_at and h.reg=o.reg and h.seen_at between p_now-interval '3 minutes' and p_now+interval '15 seconds' and public.lat_assign_actor(h.pilot_id)) then 'EN VOL'
  when p_now>=o.dep_at then 'À CONF.'
  when exists(select 1 from public.lat_assignments a where a.departure_date=o.departure_date and a.flight_number=o.flight_number and a.dep_at=o.dep_at and a.arr_at=o.arr_at and a.reg=o.reg and a.departure=o.departure and a.arrival=o.arrival and a.aircraft_type=o.aircraft_type and a.state='planned' and not public.lat_assign_review(a)) then 'AFFECTÉ'
  when not public.lat_auto_source_valid(o) then 'À VÉRIF.'
  else 'PRÉVU' end status
 from public.lat_auto_occurrences o
 where o.departure_date=d or (o.departure_date=d-1 and o.arr_at>=(d::timestamp at time zone 'UTC'))
 ), cancelled as (
 select c.departure_date,c.flight_number,c.occurrence->>'departure',c.occurrence->>'arrival',(c.occurrence->>'dep_at')::timestamptz,(c.occurrence->>'arr_at')::timestamptz,c.reg,c.occurrence->>'aircraft_type','ANNULÉ'
 from public.lat_programme_cancellations c where c.departure_date=d and c.reprogrammed_at is null and not exists(select 1 from public.lat_auto_occurrences a where a.departure_date=c.departure_date and a.flight_number=c.flight_number)
 )
 select * from (select * from curr union all select * from cancelled) q order by case aircraft_type when 'A319' then 1 when 'A320' then 2 when 'A321' then 3 when 'A359' then 4 when 'B738' then 5 when 'B38M' then 6 when 'B77W' then 7 else 8 end,dep_at,flight_number

 loop
  if not coalesce(r.flight_number ~ '^LAT[0-9]{2,4}[A-Z]?$' and r.departure ~ '^[A-Z0-9]{4}$' and r.arrival ~ '^[A-Z0-9]{4}$' and r.departure<>r.arrival and r.reg ~ '^[A-Z0-9-]{3,10}$' and r.aircraft_type in ('A319','A320','A321','A359','B738','B38M','B77W') and r.dep_at is not null and r.arr_at is not null and r.arr_at>r.dep_at,false) then invalid_n:=invalid_n+1;continue;end if;
  total:=total+1;
  case r.status when 'PRÉVU' then planned:=planned+1;when 'AFFECTÉ' then assigned:=assigned+1;when 'EN VOL' then airborne:=airborne+1;when 'ARRIVÉ' then arrived:=arrived+1;when 'ANNULÉ' then cancelled_n:=cancelled_n+1;else review_n:=review_n+1;end case;
  if r.departure_date<d then previous_night:=true;end if;
  line:=format('%-6s %-7s %-8s %-9s %-4s %-10s %s',to_char(r.dep_at at time zone 'UTC','HH24:MI')||case when r.departure_date<d then '*' else '' end,to_char(r.arr_at at time zone 'UTC','HH24:MI')||case when (r.arr_at at time zone 'UTC')::date>r.departure_date then '+'||((r.arr_at at time zone 'UTC')::date-r.departure_date)::text else '' end,r.flight_number,r.departure||'→'||r.arrival,r.aircraft_type,r.reg,r.status)||E'\n';
  group_header:='';
  if current_type is distinct from r.aircraft_type then
   group_header:=E'\n'||case r.aircraft_type when 'A319' then 'AIRBUS A319' when 'A320' then 'AIRBUS A320' when 'A321' then 'AIRBUS A321' when 'A359' then 'AIRBUS A350-900' when 'B738' then 'BOEING 737-800' when 'B38M' then 'BOEING 737 MAX 8' when 'B77W' then 'BOEING 777-300ER' end||E'\n';
  end if;
  -- Keep 600 characters free for headings, counts, notes, and closing code fence.
  if char_length(header)+char_length(descr)+char_length(group_header)+char_length(line)<=3300 then descr:=descr||group_header||line;current_type:=r.aircraft_type;shown:=shown+1;end if;
 end loop;
 omitted:=total-shown;
 title:='✈️ LES AILES TRICOLORES | DÉPARTS · '||to_char(d,'DD/MM/YYYY')||' UTC';
 stats:=case when exists(select 1 from public.lat_auto_days where departure_date=d) then 'Programme officiel LAT · **'||total||' secteur(s)** · simulation' else 'Programme officiel du jour non généré · aucun vol inventé.' end;
 return jsonb_build_object('allowed_mentions',jsonb_build_object('parse','[]'::jsonb),'embeds',jsonb_build_array(jsonb_build_object(
 'title',title,'color',1190984,'description',stats||E'\n'||format('🟡 %s prévus · 🔵 %s affectés · ✈️ %s en vol · 🟢 %s arrivés · 🔴 %s annulés · ⚪ %s à vérifier/confirmer',planned,assigned,airborne,arrived,cancelled_n,review_n)||E'\n\n'||
 case when shown>0 then E'```\n'||header||descr||'```' else 'Aucun secteur officiel confirmé.' end||
 case when omitted>0 then E'\n… '||omitted||' autre(s) secteur(s) : voir le Tracker.' else '' end||
 case when invalid_n>0 then E'\n'||invalid_n||' ligne(s) incomplète(s) non affichée(s).' else '' end||
 case when previous_night then E'\n* Départ de la veille. +1 : arrivée le lendemain du départ.' else E'\n+1 : arrivée le lendemain du départ.' end||
 E'\n**Feuille personnelle, préparation du vol et SimBrief : Tracker.**\nEn vol = partage récent vérifié ; arrivé = journal du hangar.')));
end $$;
revoke all on function public.lat_discord_board_body(timestamptz) from public,anon,authenticated;
do $verify$
declare tab record; fp jsonb; fingerprints jsonb:='{}';
begin
 for tab in select c.oid,format('%I.%I',n.nspname,c.relname) fqname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in('r','p') and c.relname in ('pilots','tracker_pilots','aircraft_state','aircraft_log','aircraft_bookings','company_flights','lat_assign_availability','lat_assign_qualifications','lat_assignments','lat_auto_settings','lat_auto_route_rules','lat_auto_days','lat_auto_occurrences','lat_crew_rosters','lat_late_dispatches','lat_parked_confirmations','lat_catalogue_archive_20261224','lat_catalogue_provenance_20261224','lat_assignment_declines','lat_programme_cancellations','lat_flex_days','lat_assignment_decline_reconsiderations','discord_webhooks','discord_planning_msgs','discord_planning_state','discord_planning_queue','lat_discord_airborne') order by c.oid
 loop execute format('select jsonb_build_array(count(*),md5(coalesce(string_agg(md5(to_jsonb(x)::text),'''' order by md5(to_jsonb(x)::text)),''''))) from %s x',tab.fqname) into fp; fingerprints:=fingerprints||jsonb_build_object(tab.fqname,fp); end loop;
 if fingerprints is distinct from current_setting('lat.discord_departures_guard')::jsonb then raise exception 'LAT_DONNEES_MODIFIEES';end if;
 if md5(pg_get_functiondef('public.discord_planning_pump()'::regprocedure))<>current_setting('lat.discord_departures_pump') or md5(pg_get_functiondef('public.lat_discord_observe(text,timestamptz,text,text,text,text)'::regprocedure))<>current_setting('lat.discord_departures_observe') then raise exception 'LAT_CRON_OU_SIGNAL_MODIFIE';end if;
 if has_function_privilege('authenticated','public.lat_discord_board_body(timestamptz)','EXECUTE') or has_function_privilege('anon','public.lat_discord_board_body(timestamptz)','EXECUTE') then raise exception 'LAT_PRIVILEGES_INCORRECTS';end if;
end $verify$;
select 'LAT_TABLEAU_DEPARTS_DISCORD_INSTALLE_DONNEES_INCHANGEES' resultat,(select count(*) from jsonb_object_keys(current_setting('lat.discord_departures_guard')::jsonb)) tables_controlees;
commit;
