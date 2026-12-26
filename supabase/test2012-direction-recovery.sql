begin;
-- LAT Tracker 2.0.1-test.2 : installation atomique des modules Direction.
-- Direction-only simulation reconciliation. Installing this migration changes no operational row.
lock table public.lat_programme_cancellations,public.lat_assignments,public.lat_auto_occurrences in share row exclusive mode nowait;
alter table public.lat_programme_cancellations drop constraint if exists lat_programme_cancellations_reason_check;
alter table public.lat_programme_cancellations add constraint lat_programme_cancellations_reason_check check(reason in ('future','unflown','interrupted'));
create table if not exists public.lat_interrupted_reconciliations (
 departure_date date not null,flight_number text not null,reg text not null,
 pilot_id uuid not null references public.pilots(id),actor_id uuid not null references public.pilots(id),
 resolved_at timestamptz not null default now(),reposition_to text not null check(reposition_to~'^[A-Z]{4}$'),
 ready_at timestamptz not null, reason text not null check(reason in ('METEO','TECHNIQUE','IMPREVU','AUTRE')),
 primary key(departure_date,flight_number)
);
alter table public.lat_interrupted_reconciliations enable row level security;
revoke all on public.lat_interrupted_reconciliations from public,anon,authenticated;

-- A completed or later flight, future rotation, any open reservation or persistent
-- recent aircraft/pilot signal blocks reconciliation. Absence of signal is NOT
-- proof of no flight, so explicit Direction attestation is also mandatory.
create or replace function public.lat_interruption_snapshot(p_day date,p_flight text,p_reg text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare a public.lat_assignments; o public.lat_auto_occurrences; s public.aircraft_state; status text:='eligible';
begin
 select * into a from public.lat_assignments x where x.departure_date=p_day and x.flight_number=p_flight and x.reg=p_reg;
 if not found or a.state<>'planned' then return jsonb_build_object('status','not_confirmed');end if;
 select * into s from public.aircraft_state x where x.reg=a.reg;
 if not found then return jsonb_build_object('status','not_confirmed');end if;
 select * into o from public.lat_auto_occurrences x where x.departure_date=a.departure_date and x.flight_number=a.flight_number;
 if not found or (o.reg,o.departure,o.arrival,o.dep_at,o.arr_at,o.aircraft_type) is distinct from (a.reg,a.departure,a.arrival,a.dep_at,a.arr_at,a.aircraft_type) then
  status:='OCCURRENCE_NON_CONFIRMEE';
 elsif a.arr_at>now() or a.dep_at<now()-interval '30 days' then status:='HORAIRE_NON_ECHU';
 elsif not s.active or s.type<>a.aircraft_type or s.location not in (a.departure,a.arrival) then status:='AVION_A_VERIFIER';
 elsif exists(select 1 from public.aircraft_bookings b where (b.reg=a.reg or b.user_id=a.pilot_id) and (b.until>now() or (b.kind='vol' and b.until>now()-interval '6 hours'))) then status:='RESERVATION_A_VERIFIER';
 elsif exists(select 1 from public.lat_discord_airborne h where (h.reg=a.reg or h.pilot_id=a.pilot_id) and h.seen_at>now()-interval '6 hours') then status:='PRESENCE_A_VERIFIER';
 elsif exists(select 1 from public.aircraft_log l where l.kind='vol' and (l.reg=a.reg or l.user_id=a.pilot_id) and l.at>=a.dep_at) or public.lat_replan_company_logged(o) then status:='VOL_CONSIGNE';
 elsif exists(select 1 from public.lat_assignments b where b.state='planned' and (b.reg=a.reg or b.pilot_id=a.pilot_id) and b.dep_at>a.dep_at) or
       exists(select 1 from public.lat_auto_occurrences b where b.reg=a.reg and b.dep_at>a.dep_at) then status:='ROTATION_SUIVANTE';
 elsif exists(select 1 from public.lat_programme_cancellations c where c.departure_date=a.departure_date and c.flight_number=a.flight_number and c.reprogrammed_at is null) then status:='ARCHIVE_EXISTANTE';
 end if;
 return jsonb_build_object('status',status,'date',a.departure_date,'flight',a.flight_number,'reg',a.reg,'pilot',public.lat_assign_matricule(a.pilot_id),
  'departure',a.departure,'arrival',a.arrival,'dep_at',a.dep_at,'arr_at',a.arr_at,'location',s.location,
  'snapshot',md5(to_jsonb(a)::text||to_jsonb(s)::text||coalesce(to_jsonb(o)::text,'')));
end $$;
revoke all on function public.lat_interruption_snapshot(date,text,text) from public,anon,authenticated;
create or replace function public.lat_interruption_read(p_reg text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if not public.lat_assign_direction() then raise exception 'DIRECTION_SEULEMENT' using errcode='42501';end if;
 if p_reg is null or p_reg !~ '^[A-Z0-9-]{3,10}$' then raise exception 'AVION_INVALIDE' using errcode='22023';end if;
 return jsonb_build_object('rows',coalesce((select jsonb_agg(public.lat_interruption_snapshot(a.departure_date,a.flight_number,a.reg) order by a.dep_at desc)
 from (select x.* from public.lat_assignments x where x.reg=p_reg and x.state='planned' and x.arr_at<=now() and x.dep_at>=now()-interval '30 days' order by x.dep_at desc limit 30)a),'[]'::jsonb));
end $$;
create or replace function public.lat_interruption_confirm(p_expected jsonb,p_airport text,p_reason text,p_attested boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare a public.lat_assignments; o public.lat_auto_occurrences; s public.aircraft_state; snap jsonb; dispatch jsonb; ready timestamptz; t timestamptz:=now();
begin
 if not public.lat_assign_direction() then raise exception 'DIRECTION_SEULEMENT' using errcode='42501';end if;
 if current_setting('transaction_isolation')<>'read committed' then raise exception 'ISOLATION_NON_SUPPORTEE' using errcode='40001';end if;
 if p_expected is null or jsonb_typeof(p_expected)<>'object' or length(p_expected::text)>4000 or p_attested is distinct from true or
    p_expected->>'status' is distinct from 'eligible' or coalesce(p_expected->>'flight','')!~'^LAT[0-9]{2,4}[A-Z]?$' or
    coalesce(p_expected->>'date','')!~'^\d{4}-\d{2}-\d{2}$' or coalesce(p_expected->>'reg','')!~'^[A-Z0-9-]{3,10}$'
    or p_airport is null or p_airport!~'^[A-Z]{4}$' or p_reason is null or p_reason not in ('METEO','TECHNIQUE','IMPREVU','AUTRE') then
    raise exception 'REGULARISATION_INVALIDE' using errcode='22023';end if;
 lock table public.pilots,public.tracker_pilots,public.aircraft_state,public.aircraft_log,public.aircraft_bookings,
  public.lat_assignments,public.lat_auto_days,public.lat_auto_occurrences,public.lat_late_dispatches,
  public.lat_programme_cancellations,public.lat_interrupted_reconciliations,public.lat_discord_airborne,public.lat_parking_gates
 in share row exclusive mode nowait;
 if to_regclass('public.company_flight_log') is not null then execute 'lock table public.company_flight_log in share row exclusive mode nowait';end if;
 if not public.lat_assign_direction() then raise exception 'DIRECTION_SEULEMENT' using errcode='42501';end if;
 snap:=public.lat_interruption_snapshot((p_expected->>'date')::date,p_expected->>'flight',p_expected->>'reg');
 if snap is distinct from p_expected then return jsonb_build_object('status','changed','reason',snap->>'status');end if;
 select * into strict a from public.lat_assignments x where x.departure_date=(snap->>'date')::date and x.flight_number=snap->>'flight' and x.reg=snap->>'reg';
 if p_airport not in (a.departure,a.arrival) then raise exception 'AEROPORT_HORS_TRAJET' using errcode='22023';end if;
 select * into strict o from public.lat_auto_occurrences x where x.departure_date=a.departure_date and x.flight_number=a.flight_number;
 select * into strict s from public.aircraft_state x where x.reg=a.reg;
 select to_jsonb(x) into dispatch from public.lat_late_dispatches x where x.departure_date=a.departure_date and x.flight_number=a.flight_number;
 -- Conservative SIM duty rest: no claimed landing or fabricated flight duration.
 ready:=greatest(t,a.occupied_until)+greatest(interval '12 hours',a.occupied_until-a.occupied_from,case when a.arr_at-a.dep_at>interval '8 hours' then interval '14 hours' else interval '12 hours' end);
 insert into public.lat_programme_cancellations(departure_date,flight_number,reg,cancelled_by,reason,occurrence,dispatch,assignment,aircraft_snapshot)
 values(a.departure_date,a.flight_number,a.reg,auth.uid(),'interrupted',to_jsonb(o),dispatch,to_jsonb(a),to_jsonb(s));
 insert into public.lat_interrupted_reconciliations(departure_date,flight_number,reg,pilot_id,actor_id,reposition_to,ready_at,reason)
 values(a.departure_date,a.flight_number,a.reg,a.pilot_id,auth.uid(),p_airport,ready,p_reason);
 update public.lat_assignments x set state='released',released_at=t where x.departure_date=a.departure_date and x.flight_number=a.flight_number and x.state='planned';
 if not found then raise exception 'AFFECTATION_MODIFIEE' using errcode='40001';end if;
 delete from public.lat_late_dispatches x where x.departure_date=o.departure_date and x.flight_number=o.flight_number;
 delete from public.lat_auto_occurrences x where x.departure_date=o.departure_date and x.flight_number=o.flight_number;
 if not found then raise exception 'OCCURRENCE_MODIFIEE' using errcode='40001';end if;
 update public.lat_auto_days x set selected_count=(select count(*) from public.lat_auto_occurrences z where z.departure_date=o.departure_date) where x.departure_date=o.departure_date;
 update public.aircraft_state set location=p_airport,updated_at=t where reg=a.reg;
 update public.lat_parking_gates set invalidated_at=t where reg=a.reg;
 insert into public.aircraft_log(reg,kind,user_id,pilot,callsign,dep,arr,minutes,note)
 values(a.reg,'direction',auth.uid(),'Direction',a.flight_number,a.departure,p_airport,0,'Vol interrompu · repositionnement administratif ('||p_reason||') · aucun atterrissage enregistré');
 return jsonb_build_object('status','reconciled','flight',a.flight_number,'reg',a.reg,'airport',p_airport,'ready_at',ready);
end $$;
revoke all on function public.lat_interruption_read(text),public.lat_interruption_confirm(jsonb,text,text,boolean) from public,anon,authenticated;
grant execute on function public.lat_interruption_read(text),public.lat_interruption_confirm(jsonb,text,text,boolean) to authenticated;
-- A released interruption must never become a new assignment/occurrence by
-- restoring a cancelled departure, even from an older client.
create or replace function public.lat_interruption_no_reopen() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if tg_table_name='lat_assignments' then
  if new.state<>'planned' then return new;end if;
 end if;
 if exists(select 1 from public.lat_interrupted_reconciliations r where r.departure_date=new.departure_date and regexp_replace(r.flight_number,'^LAT0+','LAT')=regexp_replace(new.flight_number,'^LAT0+','LAT')) then
  raise exception 'VOL_INTERROMPU_NON_REPROGRAMMABLE' using errcode='23514';end if;
 return new;
end $$;
revoke all on function public.lat_interruption_no_reopen() from public,anon,authenticated;
drop trigger if exists lat_interruption_occurrence_guard on public.lat_auto_occurrences;
create trigger lat_interruption_occurrence_guard before insert or update on public.lat_auto_occurrences for each row execute function public.lat_interruption_no_reopen();
drop trigger if exists lat_interruption_assignment_guard on public.lat_assignments;
create trigger lat_interruption_assignment_guard before insert or update on public.lat_assignments for each row execute function public.lat_interruption_no_reopen();

-- Keep the existing rest calculation intact and combine it with the conservative
-- administrative end-of-duty evidence. No administrative location is claimed
-- to be the pilot's observed arrival; the pilot uses declared base thereafter.
do $patch$
declare def text:=pg_get_functiondef('public.lat_flex_rest_for(uuid,date)'::regprocedure);
 needle text:='if release_at is null then return jsonb_build_object(''status'',''ready'');end if;';
 addition text:='select max(x.ready_at) into interruption_ready from public.lat_interrupted_reconciliations x where x.pilot_id=p_pilot and x.ready_at>=((p_day-2)::timestamp at time zone ''UTC''); if interruption_ready is not null and (release_at is null or interruption_ready>release_at+rest) then return jsonb_build_object(''status'',''ready'',''ready_at'',interruption_ready,''reason'',''REPOS_APRES_INTERRUPTION'');end if;';
begin
 if position(addition in def)=0 then
  if (length(def)-length(replace(def,needle,'')))/length(needle)<>1 or position('declare last_day date;' in def)=0 then raise exception 'LAT_REPOS_VERSION_INATTENDUE';end if;
  def:=replace(def,'declare last_day date;','declare interruption_ready timestamptz; last_day date;');
  execute replace(def,needle,addition||E'\n '||needle);
 end if;
end $patch$;
-- Prevent an explicit restore from even presenting a misleading candidate.
do $patch$
declare def text:=pg_get_functiondef('public.lat_reprogram_quote(date,text,timestamptz,timestamptz)'::regprocedure);
 needle text:='result:=public.lat_reprogram_candidates(h.occurrence->>''departure'',p_after,h.flight_number,h.reg);';
 addition text:='if h.reason=''interrupted'' then return jsonb_build_object(''status'',''unavailable'',''reason'',''VOL_INTERROMPU_NON_REPROGRAMMABLE'');end if;';
begin
 if position(addition in def)=0 then
  if (length(def)-length(replace(def,needle,'')))/length(needle)<>1 then raise exception 'LAT_REPROGRAMMATION_VERSION_INATTENDUE';end if;
  execute replace(def,needle,addition||E'\n '||needle);
 end if;
end $patch$;

-- Direction only. Installing this migration changes no operational data.
-- Requires interrupted-flight-reconciliation.sql, executed first.
do $$begin
 if to_regprocedure('public.lat_interruption_confirm(jsonb,text,text,boolean)') is null or to_regprocedure('public.lat_late_aircraft_idle(public.aircraft_state)') is null then raise exception 'MODULE_DIRECTION_REQUIS';end if;
end $$;
create table if not exists public.lat_empty_day_rebuilds (
 departure_date date primary key,rebuilt_at timestamptz not null default now(),
 actor_id uuid not null references public.pilots(id),previous_day jsonb not null,sector_count int not null check(sector_count>0)
);
alter table public.lat_empty_day_rebuilds enable row level security;
revoke all on public.lat_empty_day_rebuilds from public,anon,authenticated;

-- Exactly the expired blocking sectors of ONE aircraft; require recorded park
-- attestation, never assume that an absent signal means no flight occurred.
create or replace function public.lat_fleet_recovery_snapshot(p_reg text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare s public.aircraft_state; o public.lat_auto_occurrences; rows jsonb:='[]'; earliest timestamptz; status text:='eligible'; fingerprint text;
begin
 select * into s from public.aircraft_state x where x.reg=p_reg;
 if not found then return jsonb_build_object('status','not_confirmed');end if;
 fingerprint:=md5(to_jsonb(s)::text);
 for o in select x.* from public.lat_auto_occurrences x where x.reg=p_reg and (x.occupied_until>now() or x.arr_at>=s.updated_at) order by x.dep_at,x.flight_number loop
  earliest:=least(earliest,o.dep_at);
  rows:=rows||jsonb_build_array(jsonb_build_object('date',o.departure_date,'flight',o.flight_number,'departure',o.departure,'arrival',o.arrival,'dep_at',o.dep_at,'arr_at',o.arr_at));
  fingerprint:=md5(fingerprint||to_jsonb(o)::text);
  if o.occupied_until>now() then status:='SECTEUR_EN_COURS_OU_FUTUR';
  elsif exists(select 1 from public.lat_assignments a where a.departure_date=o.departure_date and a.flight_number=o.flight_number and a.state='planned') then status:='AFFECTATION_A_REGULARISER';
  elsif public.lat_replan_company_logged(o) or exists(select 1 from public.aircraft_log l where l.reg=p_reg and l.kind='vol' and l.at>=o.dep_at) then status:='VOL_CONSIGNE';
  elsif exists(select 1 from public.lat_programme_cancellations c where c.departure_date=o.departure_date and c.flight_number=o.flight_number and c.reprogrammed_at is null) then status:='ARCHIVE_EXISTANTE';
  end if;
 end loop;
 if not s.active or s.location!~'^[A-Z]{4}$' or s.updated_at>now()+interval '15 seconds' or s.condition<60 or s.since_check<0 or s.since_check>=9000 or s.pending_maint<>0 or s.pending_hard then status:='AVION_A_VERIFIER';
 elsif exists(select 1 from public.aircraft_bookings b where b.reg=p_reg and (b.until>now() or (b.kind='vol' and b.until>now()-interval '6 hours'))) then status:='RESERVATION_A_VERIFIER';
 elsif exists(select 1 from public.lat_discord_airborne h where h.reg=p_reg and h.seen_at>now()-interval '6 hours') then status:='PRESENCE_A_VERIFIER';
 elsif exists(select 1 from public.lat_assignments a where a.reg=p_reg and a.state='planned' and (a.occupied_until>now() or a.arr_at>=s.updated_at)) then status:='AFFECTATION_A_REGULARISER';
 elsif jsonb_array_length(rows)>24 then status:='TROP_DE_SECTEURS';
 elsif jsonb_array_length(rows)=0 and s.updated_at>=now()-interval '24 hours' then status:='NOT_NEEDED';
 end if;
 return jsonb_build_object('status',status,'reg',s.reg,'airport',s.location,'position_at',s.updated_at,'rows',rows,'snapshot',fingerprint);
end $$;
revoke all on function public.lat_fleet_recovery_snapshot(text) from public,anon,authenticated;
create or replace function public.lat_fleet_recovery_read(p_reg text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if not public.lat_assign_direction() then raise exception 'DIRECTION_SEULEMENT' using errcode='42501';end if;
 if p_reg is null or p_reg!~'^[A-Z0-9-]{3,10}$' then raise exception 'AVION_INVALIDE' using errcode='22023';end if;
 return public.lat_fleet_recovery_snapshot(p_reg);
end $$;
create or replace function public.lat_fleet_recovery_confirm(p_expected jsonb,p_attested boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare snap jsonb; s public.aircraft_state; o public.lat_auto_occurrences; depdays date[]:='{}'; d date; n int:=0; a jsonb; dispatch jsonb; t timestamptz:=now();
begin
 if not public.lat_assign_direction() then raise exception 'DIRECTION_SEULEMENT' using errcode='42501';end if;
 if current_setting('transaction_isolation')<>'read committed' then raise exception 'ISOLATION_NON_SUPPORTEE' using errcode='40001';end if;
 if p_attested is distinct from true or p_expected is null or jsonb_typeof(p_expected)<>'object' or length(p_expected::text)>24000 or coalesce(p_expected->>'reg','')!~'^[A-Z0-9-]{3,10}$' or p_expected->>'status' is distinct from 'eligible' then raise exception 'REGULARISATION_INVALIDE' using errcode='22023';end if;
 lock table public.pilots,public.tracker_pilots,public.aircraft_state,public.aircraft_log,public.aircraft_bookings,public.lat_assignments,
 public.lat_auto_days,public.lat_auto_occurrences,public.lat_late_dispatches,public.lat_programme_cancellations,public.lat_discord_airborne,
 public.lat_parked_confirmations,public.lat_parking_gates in share row exclusive mode nowait;
 if to_regclass('public.company_flight_log') is not null then execute 'lock table public.company_flight_log in share row exclusive mode nowait';end if;
 if not public.lat_assign_direction() then raise exception 'DIRECTION_SEULEMENT' using errcode='42501';end if;
 snap:=public.lat_fleet_recovery_snapshot(p_expected->>'reg');
 if snap is distinct from p_expected then return jsonb_build_object('status','changed','reason',snap->>'status');end if;
 select * into strict s from public.aircraft_state where reg=snap->>'reg';
 for o in select x.* from public.lat_auto_occurrences x where x.reg=s.reg and (x.occupied_until>now() or x.arr_at>=s.updated_at) order by x.dep_at,x.flight_number loop
  select to_jsonb(x) into a from public.lat_assignments x where x.departure_date=o.departure_date and x.flight_number=o.flight_number;
  select to_jsonb(x) into dispatch from public.lat_late_dispatches x where x.departure_date=o.departure_date and x.flight_number=o.flight_number;
  insert into public.lat_programme_cancellations(departure_date,flight_number,reg,cancelled_by,reason,occurrence,dispatch,assignment,aircraft_snapshot)
  values(o.departure_date,o.flight_number,o.reg,auth.uid(),'unflown',to_jsonb(o),dispatch,a,to_jsonb(s));
  delete from public.lat_late_dispatches x where x.departure_date=o.departure_date and x.flight_number=o.flight_number;
  delete from public.lat_auto_occurrences x where x.departure_date=o.departure_date and x.flight_number=o.flight_number;
  if not found then raise exception 'OCCURRENCE_MODIFIEE' using errcode='40001';end if;
  depdays:=array_append(depdays,o.departure_date);n:=n+1;
 end loop;
 if n<>jsonb_array_length(snap->'rows') then raise exception 'OCCURRENCE_MODIFIEE' using errcode='40001';end if;
 for d in select distinct unnest(depdays) loop
  update public.lat_auto_days x set selected_count=(select count(*) from public.lat_auto_occurrences z where z.departure_date=d) where x.departure_date=d;
 end loop;
 insert into public.lat_parked_confirmations(reg,location,previous_state_at,confirmed_by) values(s.reg,s.location,s.updated_at,auth.uid());
 update public.aircraft_state set updated_at=t where reg=s.reg and updated_at=s.updated_at;
 if not found then raise exception 'AVION_MODIFIE' using errcode='40001';end if;
 update public.lat_parking_gates set invalidated_at=t where reg=s.reg;
 insert into public.aircraft_log(reg,kind,user_id,pilot,dep,minutes,note) values(s.reg,'direction',auth.uid(),'Direction',s.location,0,'Parking confirmé par la Direction · '||n||' secteur(s) non effectué(s) archivé(s) · aucun vol enregistré');
 return jsonb_build_object('status','reconciled','reg',s.reg,'airport',s.location,'archived',n);
end $$;
revoke all on function public.lat_fleet_recovery_read(text),public.lat_fleet_recovery_confirm(jsonb,boolean) from public,anon,authenticated;
grant execute on function public.lat_fleet_recovery_read(text),public.lat_fleet_recovery_confirm(jsonb,boolean) to authenticated;

-- One explicit Direction action may regenerate an originally EMPTY day ONLY.
-- Existing dates with even a single sector, assignment or cancellation remain
-- immutable. Preserve the old row in an audit table. If there are still no
-- eligible sectors, a subtransaction rolls back even the original row deletion.
create or replace function public.lat_empty_day_rebuild(p_day date) returns jsonb
language plpgsql security definer set search_path='' as $$
declare old_day public.lat_auto_days; p jsonb; result jsonb; d date:=(now() at time zone 'UTC')::date;
begin
 if not public.lat_assign_direction() then raise exception 'DIRECTION_SEULEMENT' using errcode='42501';end if;
 if current_setting('transaction_isolation')<>'read committed' then raise exception 'ISOLATION_NON_SUPPORTEE' using errcode='40001';end if;
 if p_day is distinct from d then raise exception 'DATE_UTC_INVALIDE' using errcode='22023';end if;
 lock table public.company_flights,public.pilots,public.tracker_pilots,public.aircraft_state,public.aircraft_bookings,public.lat_assignments,
 public.lat_auto_settings,public.lat_auto_route_rules,public.lat_auto_days,public.lat_auto_occurrences,public.lat_programme_cancellations,
 public.lat_late_dispatches,public.lat_empty_day_rebuilds in share row exclusive mode nowait;
 if not public.lat_assign_direction() then raise exception 'DIRECTION_SEULEMENT' using errcode='42501';end if;
 if not exists(select 1 from public.lat_auto_settings where singleton and enabled) then return jsonb_build_object('status','inactive');end if;
 select * into old_day from public.lat_auto_days where departure_date=d;
 if not found then return jsonb_build_object('status','not-generated');end if;
 if old_day.selected_count<>0 or exists(select 1 from public.lat_auto_occurrences where departure_date=d)
 or exists(select 1 from public.lat_assignments where departure_date=d)
 or exists(select 1 from public.lat_programme_cancellations where departure_date=d)
 or exists(select 1 from public.lat_late_dispatches where departure_date=d)
 or exists(select 1 from public.lat_empty_day_rebuilds where departure_date=d) then
  return jsonb_build_object('status','blocked','reason','PROGRAMME_NON_VIDE_OU_ARCHIVE');end if;
 begin
  delete from public.lat_auto_days where departure_date=d;
  p:=public.lat_auto_preview(d);
  if p->>'status' is distinct from 'preview' or coalesce((p->>'selected_count')::int,0)<=0 then raise exception 'AUCUNE_CAPACITE_VALIDEE' using errcode='PZ001';end if;
  result:=public.lat_auto_confirm(d,p,false);
  if result->>'status' is distinct from 'official' or (result->>'count')::int<=0 then raise exception 'AUCUNE_CAPACITE_VALIDEE' using errcode='PZ001';end if;
  insert into public.lat_empty_day_rebuilds(departure_date,actor_id,previous_day,sector_count) values(d,auth.uid(),to_jsonb(old_day),(result->>'count')::int);
  return result||jsonb_build_object('status','rebuilt');
 exception when sqlstate 'PZ001' then
  return jsonb_build_object('status','empty','reason','AUCUNE_CAPACITE_VALIDEE');
 end;
end $$;
revoke all on function public.lat_empty_day_rebuild(date) from public,anon,authenticated;
grant execute on function public.lat_empty_day_rebuild(date) to authenticated;

-- Personal forecast: reuse the exact installed Direction engine, not a second
-- invented scheduler. The private function cannot be called by pilots. Only
-- the authenticated pilot's own projected rows are returned, never published.
do $clone$
declare def text:=pg_get_functiondef('public.lat_roster_preview(date,date)'::regprocedure);
 h text:='public.lat_roster_preview(p_first date, p_last date)';
 g text:='if not public.lat_assign_direction() then raise exception ''DIRECTION_SEULEMENT'' using errcode=''42501'';end if;';
begin
 if (length(def)-length(replace(def,h,'')))/length(h)<>1 or (length(def)-length(replace(def,g,'')))/length(g)<>1 then raise exception 'LAT_ROSTER_VERSION_INATTENDUE';end if;
 def:=replace(def,h,'public.lat_roster_personal_engine(p_first date, p_last date)');
 def:=replace(def,g,'if not public.lat_assign_actor(auth.uid()) then raise exception ''PILOTE_NON_AUTORISE'' using errcode=''42501'';end if;');
 execute def;
end $clone$;
revoke all on function public.lat_roster_personal_engine(date,date) from public,anon,authenticated;
create or replace function public.lat_roster_personal_preview() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare d date:=(now() at time zone 'UTC')::date; me text; result jsonb; rows jsonb;
begin
 if not public.lat_assign_actor(auth.uid()) then raise exception 'PILOTE_NON_AUTORISE' using errcode='42501';end if;
 me:=public.lat_assign_matricule(auth.uid());
 if me is null then raise exception 'PILOTE_NON_AUTORISE' using errcode='42501';end if;
 result:=public.lat_roster_personal_engine(d+1,d+13);
 select coalesce(jsonb_agg(x.value order by x.value->>'dep_at'),'[]'::jsonb) into rows from jsonb_array_elements(result->'rows') x where x.value->>'pilot'=me;
 return jsonb_build_object('first',d+1,'last',d+13,'mode','personal-preview','published',false,'rows',rows);
end $$;
revoke all on function public.lat_roster_personal_preview() from public,anon,authenticated;
grant execute on function public.lat_roster_personal_preview() to authenticated;

-- An administrative interrupted-flight resolution does not authorize a new
-- assignment during the preserved rest period even with manual availability.
create or replace function public.lat_interruption_rest_guard() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.state='planned' and exists(select 1 from public.lat_interrupted_reconciliations r where r.pilot_id=new.pilot_id and r.ready_at>new.occupied_from and r.resolved_at<new.occupied_until) then
  raise exception 'LAT_REPOS_APRES_INTERRUPTION' using errcode='23514';end if;
 return new;
end $$;
revoke all on function public.lat_interruption_rest_guard() from public,anon,authenticated;
drop trigger if exists lat_interruption_rest_guard on public.lat_assignments;
create trigger lat_interruption_rest_guard before insert or update on public.lat_assignments for each row execute function public.lat_interruption_rest_guard();

notify pgrst,'reload schema';
commit;
select 'LAT_TRACKER_201_TEST2_DIRECTION_INSTALLEE' resultat;
