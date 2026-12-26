begin;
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
notify pgrst,'reload schema';
commit;
select 'LAT_REGULARISATION_DIRECTION_INSTALLEE' resultat;
