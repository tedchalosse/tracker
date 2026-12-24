-- LAT planning Discord officiel. Activation par Direction, pas d'appel HTTP pendant l'installation.
begin;
do $guard$
declare tab record; fp jsonb; fingerprints jsonb:='{}';
begin
 for tab in select c.oid,format('%I.%I',n.nspname,c.relname) fqname from pg_class c join pg_namespace n on n.oid=c.relnamespace
 where n.nspname='public' and c.relkind in('r','p') and c.relname in ('pilots','tracker_pilots','aircraft_state','aircraft_log','aircraft_bookings','company_flights','lat_assign_availability','lat_assign_qualifications','lat_assignments','lat_auto_settings','lat_auto_route_rules','lat_auto_days','lat_auto_occurrences','lat_crew_rosters','lat_late_dispatches','lat_parked_confirmations','lat_catalogue_archive_20261224','lat_catalogue_provenance_20261224','lat_assignment_declines','lat_programme_cancellations') order by c.oid
 loop
 execute 'lock table '||tab.fqname||' in share mode nowait';
 execute format('select jsonb_build_array(count(*),md5(coalesce(string_agg(md5(to_jsonb(x)::text),'''' order by md5(to_jsonb(x)::text)),''''))) from %s x',tab.fqname) into fp;
 fingerprints:=fingerprints||jsonb_build_object(tab.fqname,fp);
 end loop;
 if (select count(*) from jsonb_object_keys(fingerprints))<>20 or to_regprocedure('public.lat_reprogram_confirm(jsonb)') is null or to_regclass('public.discord_planning_msgs') is null or to_regclass('public.discord_webhooks') is null then raise exception 'LAT_TEST33_ET_DISCORD_PLANNING_REQUIS';end if;
 perform set_config('lat.discord_guard',fingerprints::text,true);
end $guard$;
-- pg_net handles the initial asynchronous POST; pgsql-http supports PATCH only
-- from the minute cron worker, not a pilot RPC or flight-report trigger.
do $ext$begin
 if to_regprocedure('extensions.http_patch(character varying,character varying,character varying)') is null then
  create extension if not exists http with schema extensions;
 end if;
 if to_regprocedure('extensions.http_patch(character varying,character varying,character varying)') is null then raise exception 'LAT_EXTENSION_HTTP_REQUISE';end if;
end $ext$;
create table if not exists public.lat_discord_airborne(
 departure_date date not null,flight_number text not null,dep_at timestamptz not null,reg text not null,
 pilot_id uuid not null references public.pilots(id) on delete cascade,seen_at timestamptz not null default now(),
 primary key(departure_date,flight_number,dep_at,reg)
);
alter table public.lat_discord_airborne enable row level security;
revoke all on public.lat_discord_airborne from public,anon,authenticated;
-- Signal volontaire du Tracker (aucune position, aucun nom envoyé à Discord).
create or replace function public.lat_discord_observe(p_flight text,p_dep_at timestamptz,p_reg text,p_from text,p_to text,p_type text)
returns boolean language plpgsql security definer set search_path='' as $$
declare o public.lat_auto_occurrences; who uuid:=auth.uid();
begin
 if not public.lat_assign_actor(who) then return false;end if;
 if p_flight is null and p_dep_at is null and p_reg is null and p_from is null and p_to is null and p_type is null then delete from public.lat_discord_airborne where pilot_id=who; return true;end if;
 select * into o from public.lat_auto_occurrences a where a.departure_date=(p_dep_at at time zone 'UTC')::date and a.flight_number=p_flight and a.dep_at=p_dep_at and a.reg=p_reg and a.departure=p_from and a.arrival=p_to and a.aircraft_type=p_type;
 if not found or now() not between o.occupied_from and o.arr_at+interval '6 hours' then return false;end if;
 if not exists(select 1 from public.lat_assignments a join public.aircraft_bookings b on b.reg=a.reg and b.user_id=a.pilot_id and b.kind='vol' and b.until>now()
 where a.departure_date=o.departure_date and a.flight_number=o.flight_number and a.dep_at=o.dep_at and a.arr_at=o.arr_at and a.reg=o.reg and a.departure=o.departure and a.arrival=o.arrival and a.aircraft_type=o.aircraft_type and a.pilot_id=who and a.state='planned') then return false;end if;
 insert into public.lat_discord_airborne(departure_date,flight_number,dep_at,reg,pilot_id,seen_at) values(o.departure_date,o.flight_number,o.dep_at,o.reg,who,now())
 on conflict(departure_date,flight_number,dep_at,reg) do update set pilot_id=excluded.pilot_id,seen_at=excluded.seen_at where public.lat_discord_airborne.seen_at<now()-interval '30 seconds';
 return true;
end $$;
revoke all on function public.lat_discord_observe(text,timestamptz,text,text,text,text) from public,anon;
grant execute on function public.lat_discord_observe(text,timestamptz,text,text,text,text) to authenticated;
-- État réel : arrivée consignée exactement, partage en vol récent et réservation
-- vérifiée, affectation vérifiée, puis programme. L'horaire jamais une observation.
create or replace function public.lat_discord_board_body(p_now timestamptz) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare d date:=(p_now at time zone 'UTC')::date; r record; descr text:=''; line text; shown int:=0; total int:=0; stats text; omitted int; title text; 
begin
 for r in with curr as (
 select o.departure_date,o.flight_number,o.departure,o.arrival,o.dep_at,o.arr_at,o.reg,o.aircraft_type,
 case
  when exists(select 1 from public.aircraft_log l where l.reg=o.reg and l.kind='vol' and regexp_replace(upper(btrim(l.callsign)),'^LAT0+','LAT')=regexp_replace(o.flight_number,'^LAT0+','LAT') and l.dep=o.departure and l.arr=o.arrival and l.at between o.dep_at and least(p_now,o.arr_at+interval '6 hours')) then '🟢 Arrivé'
  when exists(select 1 from public.lat_discord_airborne h join public.lat_assignments a on a.departure_date=h.departure_date and a.flight_number=h.flight_number and a.dep_at=h.dep_at and a.reg=h.reg and a.pilot_id=h.pilot_id and a.state='planned' join public.aircraft_bookings b on b.reg=h.reg and b.user_id=h.pilot_id and b.kind='vol' and b.until>p_now
   where h.departure_date=o.departure_date and h.flight_number=o.flight_number and h.dep_at=o.dep_at and h.reg=o.reg and h.seen_at between p_now-interval '3 minutes' and p_now+interval '15 seconds' and public.lat_assign_actor(h.pilot_id)) then '✈️ En vol'
  when p_now>=o.dep_at then '⚪ À confirmer'
  when exists(select 1 from public.lat_assignments a where a.departure_date=o.departure_date and a.flight_number=o.flight_number and a.dep_at=o.dep_at and a.arr_at=o.arr_at and a.reg=o.reg and a.departure=o.departure and a.arrival=o.arrival and a.aircraft_type=o.aircraft_type and a.state='planned' and not public.lat_assign_review(a)) then '🔵 Affecté'
  when not public.lat_auto_source_valid(o) then '⚪ À vérifier'
  else '🟡 Programmé' end status
 from public.lat_auto_occurrences o
 where o.departure_date=d or (o.departure_date=d-1 and o.arr_at>=(d::timestamp at time zone 'UTC'))
 ), cancelled as (
 select c.departure_date,c.flight_number,c.occurrence->>'departure',c.occurrence->>'arrival',(c.occurrence->>'dep_at')::timestamptz,(c.occurrence->>'arr_at')::timestamptz,c.reg,c.occurrence->>'aircraft_type','🔴 Annulé'
 from public.lat_programme_cancellations c where c.departure_date=d and c.reprogrammed_at is null
 )
 select * from (select * from curr union all select * from cancelled) q order by dep_at,flight_number
 loop
  total:=total+1;
  if r.flight_number !~ '^LAT[0-9]{2,4}[A-Z]?$' or r.departure !~ '^[A-Z0-9]{4}$' or r.arrival !~ '^[A-Z0-9]{4}$' or r.reg !~ '^[A-Z0-9-]{3,10}$' or r.aircraft_type not in ('A319','A320','A321','A359','B738','B38M','B77W') then continue;end if;
  line:=format('`%sZ–%sZ%s` **%s** %s → %s · %s %s · %s%s',to_char(r.dep_at at time zone 'UTC','HH24:MI'),to_char(r.arr_at at time zone 'UTC','HH24:MI'),case when (r.arr_at at time zone 'UTC')::date>r.departure_date then '+1' else '' end,r.flight_number,r.departure,r.arrival,r.aircraft_type,r.reg,r.status,case when r.departure_date<d then ' (veille)' else '' end)||E'\n';
  if char_length(descr)+char_length(line)<=3500 then descr:=descr||line;shown:=shown+1;end if;
 end loop;
 omitted:=total-shown;
 title:='✈️ Les Ailes Tricolores · Programme officiel '||to_char(d,'DD/MM/YYYY')||' UTC';
 stats:=case when exists(select 1 from public.lat_auto_days where departure_date=d) then 'Programme officiel daté · '||total||' secteur(s) affichable(s), veille nocturne incluse.' else 'Programme officiel du jour non généré. Aucune suggestion.' end;
 return jsonb_build_object('allowed_mentions',jsonb_build_object('parse','[]'::jsonb),'embeds',jsonb_build_array(jsonb_build_object('title',title,'color',660042,'description',stats||E'\n\n'||coalesce(nullif(descr,''),'Aucun secteur officiel confirmé.')||case when omitted>0 then E'\n… '||omitted||' secteur(s) supplémentaires : voir le Tracker.' else '' end||E'\n**Ma feuille de service et SimBrief : Tracker.**\nEn vol = partage volontaire récent ; arrivé = journal du hangar.')));
end $$;
revoke all on function public.lat_discord_board_body(timestamptz) from public,anon,authenticated;
alter table public.discord_planning_state add column if not exists official_hash text;
alter table public.discord_planning_state add column if not exists official_target text;
alter table public.discord_planning_state add column if not exists official_retry_at timestamptz;
alter table public.discord_planning_state add column if not exists official_error text;
alter table public.discord_planning_msgs add column if not exists official_payload_hash text;
alter table public.discord_planning_msgs add column if not exists delete_request_id bigint;
alter table public.discord_planning_msgs add column if not exists delete_requested_at timestamptz;
-- Un ancien déclencheur / client ne fait que demander le rafraîchissement:
-- le cron de minute existant est le seul à faire PATCH, jamais les pilotes.
create or replace function public.discord_planning_refresh(p_force boolean default false) returns int
language sql security definer set search_path='' as $$select 0$$;
revoke all on function public.discord_planning_refresh(boolean) from public,anon,authenticated;
create or replace function public.lat_discord_msgid(p_content text) returns text
language plpgsql immutable set search_path='' as $$
declare m text;begin m:=p_content::jsonb->>'id';return case when m~'^[0-9]{15,22}$' then m end;exception when others then return null;end $$;
revoke all on function public.lat_discord_msgid(text) from public,anon,authenticated;
create or replace function public.discord_planning_pump() returns int
language plpgsql security definer set search_path='' as $$
declare hook text; m record; st public.discord_planning_state; rid bigint; code int; resp text; mid text; body jsonb; h text; target record; n timestamptz:=now(); changed int:=0;
begin
 if not pg_try_advisory_xact_lock(14221,935) then return 0;end if;
 select url into hook from public.discord_webhooks where kind='planning';
 if hook is null then return 0;end if;
 if hook !~ '^https://(discord\.com|discordapp\.com|ptb\.discord\.com|canary\.discord\.com)/api/webhooks/[0-9]{15,22}/[A-Za-z0-9_.-]{20,200}$' then update public.discord_planning_state set official_error='Webhook planning non confirmé.' where id=1;return 0;end if;
 select * into st from public.discord_planning_state where id=1 for update;
 if st.official_retry_at>n then return 0;end if;
 -- Ne jamais republier si un ancien POST est ambigu, même après expiration des réponses.
 for m in select * from public.discord_planning_msgs order by posted_at,request_id loop
  if m.msg_id is null then
   code:=null;resp:=null;select r.status_code,r.content into code,resp from net._http_response r where r.id=m.request_id;
   mid:=case when code between 200 and 299 then public.lat_discord_msgid(resp) end;
   if mid is not null then update public.discord_planning_msgs set msg_id=mid where request_id=m.request_id;
   elsif code in(400,401,403,404,429) then delete from public.discord_planning_msgs where request_id=m.request_id;update public.discord_planning_state set official_retry_at=n+interval '15 minutes',official_error='POST refusé, nouvelle tentative différée.' where id=1;return 0;
   else update public.discord_planning_state set official_error='POST précédent non confirmé ; aucune duplication.' where id=1;return 0;end if;
  elsif m.msg_id !~ '^[0-9]{15,22}$' then update public.discord_planning_state set official_error='ID message non confirmé.' where id=1;return 0;end if;
  if m.delete_request_id is not null then
   code:=null;select status_code into code from net._http_response where id=m.delete_request_id;
   if code between 200 and 299 or code=404 then delete from public.discord_planning_msgs where request_id=m.request_id;
   elsif m.delete_requested_at<n-interval '5 minutes' then
    rid:=net.http_delete(url:=hook||'/messages/'||m.msg_id);update public.discord_planning_msgs set delete_request_id=rid,delete_requested_at=n where request_id=m.request_id;
    return 0;
   else return 0;end if;
  end if;
 end loop;
 delete from public.discord_planning_queue where true;
 delete from public.lat_discord_airborne where seen_at<n-interval '2 days';
 body:=public.lat_discord_board_body(n);h:=md5(body::text);
 select * into target from public.discord_planning_msgs order by case when msg_id=st.official_target then 0 else 1 end,posted_at desc,request_id desc limit 1;
 if not found then
  rid:=net.http_post(url:=hook||'?wait=true',headers:='{"Content-Type":"application/json"}'::jsonb,body:=body);
  insert into public.discord_planning_msgs(request_id,official_payload_hash) values(rid,h);
  update public.discord_planning_state set official_target=null,official_hash=null,refreshed_at=n,official_error=null where id=1;
  return 1;
 end if;
 if target.official_payload_hash is distinct from h then
  begin
   select x.status,x.content into code,resp from extensions.http_patch((hook||'/messages/'||target.msg_id)::varchar,body::text::varchar,'application/json'::varchar) x;
  exception when others then
   update public.discord_planning_state set official_retry_at=n+interval '3 minutes',official_error='Édition non confirmée ; même message conservé.' where id=1;return 0;
  end;
  if code=404 then delete from public.discord_planning_msgs where request_id=target.request_id;update public.discord_planning_state set official_target=null,official_hash=null where id=1;return 0;end if;
  if code is null or code<200 or code>299 or public.lat_discord_msgid(resp) is distinct from target.msg_id then
   update public.discord_planning_state set official_retry_at=n+interval '15 minutes',official_error='Édition refusée ou non confirmée ; aucun nouveau POST.' where id=1;return 0;
  end if;
  update public.discord_planning_msgs set official_payload_hash=h where request_id=target.request_id;
  changed:=1;
 end if;
 update public.discord_planning_state set official_target=target.msg_id,official_hash=h,refreshed_at=n,official_error=null where id=1;
 -- Nettoyer seulement les ID effectivement connus du précédent planning, après
 -- avoir confirmé le successeur édité. Jamais d'effacement du message conservé.
 for m in select * from public.discord_planning_msgs where request_id<>target.request_id order by posted_at limit 5 loop
  if m.msg_id=target.msg_id then delete from public.discord_planning_msgs where request_id=m.request_id;continue;end if;
  rid:=net.http_delete(url:=hook||'/messages/'||m.msg_id);
  update public.discord_planning_msgs set delete_request_id=rid,delete_requested_at=n where request_id=m.request_id;
 end loop;
 return changed;
end $$;
revoke all on function public.discord_planning_pump() from public,anon,authenticated;
-- Existing cron remains the exclusive worker. If missing, install exactly one.
do $cron$begin
 if not exists(select 1 from cron.job where jobname='discord-planning-pump' and active) then perform cron.schedule('discord-planning-pump','* * * * *','select public.discord_planning_pump()');end if;
end $cron$;
do $verify$
declare tab record; fp jsonb; fingerprints jsonb:='{}';
begin
 for tab in select c.oid,format('%I.%I',n.nspname,c.relname) fqname from pg_class c join pg_namespace n on n.oid=c.relnamespace
 where n.nspname='public' and c.relkind in('r','p') and c.relname in ('pilots','tracker_pilots','aircraft_state','aircraft_log','aircraft_bookings','company_flights','lat_assign_availability','lat_assign_qualifications','lat_assignments','lat_auto_settings','lat_auto_route_rules','lat_auto_days','lat_auto_occurrences','lat_crew_rosters','lat_late_dispatches','lat_parked_confirmations','lat_catalogue_archive_20261224','lat_catalogue_provenance_20261224','lat_assignment_declines','lat_programme_cancellations') order by c.oid
 loop execute format('select jsonb_build_array(count(*),md5(coalesce(string_agg(md5(to_jsonb(x)::text),'''' order by md5(to_jsonb(x)::text)),''''))) from %s x',tab.fqname) into fp;fingerprints:=fingerprints||jsonb_build_object(tab.fqname,fp);end loop;
 if fingerprints is distinct from current_setting('lat.discord_guard')::jsonb then raise exception 'LAT_DONNEES_MODIFIEES';end if;
 if has_function_privilege('authenticated','public.discord_planning_pump()','EXECUTE') or has_function_privilege('anon','public.lat_discord_observe(text,timestamptz,text,text,text,text)','EXECUTE') or has_table_privilege('authenticated','public.lat_discord_airborne','SELECT') then raise exception 'LAT_PRIVILEGES_INCORRECTS';end if;
end $verify$;
commit;
select 'LAT_PLANNING_DISCORD_OFFICIEL_INSTALLE_DONNEES_INCHANGEES' resultat,20 tables_controlees;
