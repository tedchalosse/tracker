-- Les Ailes Tricolores - assistance équipage volontaire.
-- Aucun diagnostic envoyé sans action explicite du pilote. Seulement un code
-- prédéfini et, si confirmé par le serveur, son secteur exact. Pas de chemin
-- de fichiers, mot de passe, ID SimBrief, OFP, position ou log brut.
begin;
do $guard$
declare tab record; f jsonb; fingerprints jsonb:='{}';
begin
 if to_regprocedure('public.lat_assign_actor(uuid)') is null or to_regprocedure('public.lat_assign_direction()') is null or to_regclass('public.lat_assignments') is null then raise exception 'LAT_MODULES_REQUIS';end if;
 for tab in select c.oid,format('%I.%I',n.nspname,c.relname) fqname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in('r','p') and c.relname in ('pilots','tracker_pilots','aircraft_state','aircraft_log','aircraft_bookings','company_flights','lat_assign_availability','lat_assign_qualifications','lat_assignments','lat_auto_settings','lat_auto_route_rules','lat_auto_days','lat_auto_occurrences','lat_crew_rosters','lat_late_dispatches','lat_parked_confirmations','lat_catalogue_archive_20261224','lat_catalogue_provenance_20261224','lat_assignment_declines','lat_programme_cancellations','lat_flex_days','lat_assignment_decline_reconsiderations','discord_webhooks','discord_planning_msgs','discord_planning_state','discord_planning_queue','lat_discord_airborne') order by c.oid
 loop execute 'lock table '||tab.fqname||' in share mode nowait'; execute format('select jsonb_build_array(count(*),md5(coalesce(string_agg(md5(to_jsonb(x)::text),'''' order by md5(to_jsonb(x)::text)),''''))) from %s x',tab.fqname) into f; fingerprints:=fingerprints||jsonb_build_object(tab.fqname,f);end loop;
 if (select count(*) from jsonb_object_keys(fingerprints))<>27 then raise exception 'LAT_TABLES_REQUISES_ABSENTES';end if;
 perform set_config('lat.support.guard',fingerprints::text,true);
end $guard$;
create table if not exists public.lat_pilot_support(
 id bigint generated always as identity primary key,
 pilot_id uuid not null references public.pilots(id) on delete cascade,
 day date not null, scope_key text not null,
 flight_number text, reg text,
 code text not null check(code in ('PLANNING_EMPTY','PLANNING_UNAVAILABLE','RESERVATION_UNCONFIRMED','OFP_UNAVAILABLE','OFP_FLIGHT','OFP_REG','OFP_TYPE','OFP_ROUTE','OFP_TIME','OFP_STALE','OFP_USED','OFP_INVALID','AIRCRAFT_MISSING','AIRCRAFT_UNKNOWN','LIVERY_MISSING','LIVERY_UNKNOWN','MSFS_NOT_CONNECTED','MSFS_LAUNCH_FAILED','START_BLOCKED')),
 status text not null default 'open' check(status in ('open','resolved')),
 first_reported_at timestamptz not null default now(), last_reported_at timestamptz not null default now(),
 reports int not null default 1 check(reports between 1 and 9999),
 resolved_at timestamptz, resolved_by uuid references public.pilots(id) on delete set null,
 unique(pilot_id,day,scope_key,code),
 check ((flight_number is null and reg is null and scope_key='planning') or
 (flight_number~'^LAT[0-9]{2,4}[A-Z]?$' and reg~'^[A-Z0-9-]{3,10}$' and scope_key=flight_number||'/'||reg)),
 check (status='open' and resolved_at is null and resolved_by is null or status='resolved' and resolved_at is not null)
);
alter table public.lat_pilot_support enable row level security;
revoke all on public.lat_pilot_support from public,anon,authenticated;
revoke all on sequence public.lat_pilot_support_id_seq from public,anon,authenticated;
create or replace function public.lat_support_report(p_code text,p_day date,p_flight text default null,p_reg text default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); today date:=(now() at time zone 'UTC')::date; scope text; x public.lat_pilot_support;
begin
 if not public.lat_assign_actor(me) then raise exception 'PILOTE_NON_AUTORISE' using errcode='42501';end if;
 if p_code is null or p_code not in ('PLANNING_EMPTY','PLANNING_UNAVAILABLE','RESERVATION_UNCONFIRMED','OFP_UNAVAILABLE','OFP_FLIGHT','OFP_REG','OFP_TYPE','OFP_ROUTE','OFP_TIME','OFP_STALE','OFP_USED','OFP_INVALID','AIRCRAFT_MISSING','AIRCRAFT_UNKNOWN','LIVERY_MISSING','LIVERY_UNKNOWN','MSFS_NOT_CONNECTED','MSFS_LAUNCH_FAILED','START_BLOCKED') or p_day is null or p_day not between today-1 and today+1 then raise exception 'DIAGNOSTIC_INVALIDE' using errcode='22023';end if;
 if p_flight is null and p_reg is null then
  if p_code not in ('PLANNING_EMPTY','PLANNING_UNAVAILABLE','RESERVATION_UNCONFIRMED') then raise exception 'SECTEUR_NON_CONFIRME' using errcode='22023';end if;
  scope:='planning';
 else
  if p_flight is null or p_reg is null or p_flight!~'^LAT[0-9]{2,4}[A-Z]?$' or p_reg!~'^[A-Z0-9-]{3,10}$' then raise exception 'DIAGNOSTIC_INVALIDE' using errcode='22023';end if;
  if not exists(select 1 from public.lat_assignments a where a.pilot_id=me and a.departure_date=p_day and a.flight_number=p_flight and a.reg=p_reg and a.state='planned') then raise exception 'SECTEUR_NON_CONFIRME' using errcode='42501';end if;
  scope:=p_flight||'/'||p_reg;
 end if;
 -- Rate limit the distinct issues a pilot can send per UTC day. Repeated clicks
 -- update only that pilot's matching issue; no synthetic report, booking or flight.
 if (select count(*) from public.lat_pilot_support where pilot_id=me and day=p_day)>=20 and not exists(select 1 from public.lat_pilot_support where pilot_id=me and day=p_day and scope_key=scope and code=p_code) then raise exception 'TROP_DE_DIAGNOSTICS' using errcode='22023';end if;
 insert into public.lat_pilot_support(pilot_id,day,scope_key,flight_number,reg,code) values(me,p_day,scope,p_flight,p_reg,p_code)
 on conflict(pilot_id,day,scope_key,code) do update set
  last_reported_at=now(),reports=least(9999,public.lat_pilot_support.reports+1),status='open',resolved_at=null,resolved_by=null
 returning * into x;
 return jsonb_build_object('id',x.id,'status',x.status,'code',x.code,'reported_at',x.last_reported_at);
end $$;
create or replace function public.lat_support_read_own() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare me uuid:=auth.uid(); rows jsonb;
begin
 if not public.lat_assign_actor(me) then raise exception 'PILOTE_NON_AUTORISE' using errcode='42501';end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'day',x.day,'flight',x.flight_number,'reg',x.reg,'code',x.code,'status',x.status,'last_reported_at',x.last_reported_at,'reports',x.reports,'resolved_at',x.resolved_at) order by x.last_reported_at desc,x.id desc),'[]'::jsonb) into rows
 from (select * from public.lat_pilot_support where pilot_id=me and last_reported_at>now()-interval '30 days' order by last_reported_at desc,id desc limit 30)x;
 return jsonb_build_object('rows',rows);
end $$;
create or replace function public.lat_support_read_direction() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare rows jsonb;
begin
 if not public.lat_assign_direction() then raise exception 'DIRECTION_SEULEMENT' using errcode='42501';end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'pilot',public.lat_assign_matricule(x.pilot_id),'pseudo',p.pseudo,
 'day',x.day,'flight',x.flight_number,'reg',x.reg,'code',x.code,'status',x.status,'last_reported_at',x.last_reported_at,'reports',x.reports,'resolved_at',x.resolved_at) order by (x.status='open') desc,x.last_reported_at desc,x.id desc),'[]'::jsonb) into rows
 from (select * from public.lat_pilot_support where status='open' or last_reported_at>now()-interval '30 days' order by (status='open') desc,last_reported_at desc,id desc limit 100)x
 join public.pilots p on p.id=x.pilot_id;
 return jsonb_build_object('rows',rows,'as_of',now());
end $$;
create or replace function public.lat_support_resolve(p_id bigint) returns boolean
language plpgsql security definer set search_path='' as $$
begin
 if not public.lat_assign_direction() then raise exception 'DIRECTION_SEULEMENT' using errcode='42501';end if;
 if p_id is null or p_id<=0 then raise exception 'DIAGNOSTIC_INVALIDE' using errcode='22023';end if;
 update public.lat_pilot_support set status='resolved',resolved_at=now(),resolved_by=auth.uid() where id=p_id and status='open';
 return found;
end $$;
revoke all on function public.lat_support_report(text,date,text,text),public.lat_support_read_own(),public.lat_support_read_direction(),public.lat_support_resolve(bigint) from public,anon,authenticated;
grant execute on function public.lat_support_report(text,date,text,text),public.lat_support_read_own(),public.lat_support_read_direction(),public.lat_support_resolve(bigint) to authenticated;
do $verify$
declare tab record; f jsonb; fingerprints jsonb:='{}';
begin
 for tab in select c.oid,format('%I.%I',n.nspname,c.relname) fqname from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in('r','p') and c.relname in ('pilots','tracker_pilots','aircraft_state','aircraft_log','aircraft_bookings','company_flights','lat_assign_availability','lat_assign_qualifications','lat_assignments','lat_auto_settings','lat_auto_route_rules','lat_auto_days','lat_auto_occurrences','lat_crew_rosters','lat_late_dispatches','lat_parked_confirmations','lat_catalogue_archive_20261224','lat_catalogue_provenance_20261224','lat_assignment_declines','lat_programme_cancellations','lat_flex_days','lat_assignment_decline_reconsiderations','discord_webhooks','discord_planning_msgs','discord_planning_state','discord_planning_queue','lat_discord_airborne') order by c.oid
 loop  execute format('select jsonb_build_array(count(*),md5(coalesce(string_agg(md5(to_jsonb(x)::text),'''' order by md5(to_jsonb(x)::text)),''''))) from %s x',tab.fqname) into f; fingerprints:=fingerprints||jsonb_build_object(tab.fqname,f);end loop;
 if fingerprints is distinct from current_setting('lat.support.guard')::jsonb then raise exception 'LAT_DONNEES_MODIFIEES';end if;
 if has_table_privilege('authenticated','public.lat_pilot_support','select') or has_table_privilege('authenticated','public.lat_pilot_support','insert') or has_function_privilege('anon','public.lat_support_report(text,date,text,text)','execute') or has_function_privilege('anon','public.lat_support_read_direction()','execute') then raise exception 'LAT_PRIVILEGES_INCORRECTS';end if;
end $verify$;
select 'LAT_ASSISTANCE_PILOTES_INSTALLEE_DONNEES_INCHANGEES' resultat,(select count(*) from jsonb_object_keys(current_setting('lat.support.guard')::jsonb)) tables_controlees;
commit;
