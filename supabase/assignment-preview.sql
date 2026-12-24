-- PREVIEW Test.19 ONLY · ne pas appliquer à la production sans validation distincte.
-- Dépendances: chat.sql, tracker-pilots.sql, avions.sql, hangar.sql, vols.sql.
-- Affectations planifiées, pas de réservation, de rotation inventée ni de modification d'horaire.
begin;
create extension if not exists btree_gist;

-- La liste est celle des types actuellement supportés dans le hangar LAT.
-- Aucun vol existant n'est modifié. Les anciens clients Direction ne savent éditer
-- que A320/B77W : ne pas ouvrir l'édition de nouveaux types via un ancien client.
alter table public.company_flights drop constraint if exists company_flights_aircraft_type_check;
alter table public.company_flights add constraint company_flights_aircraft_type_check
  check (aircraft_type in ('A319','A320','A321','A359','B738','B38M','B77W'));

create table if not exists public.lat_assign_availability (
  id bigint generated always as identity primary key,
  pilot_id uuid not null references public.pilots(id) on delete cascade,
  starts_at timestamptz not null, ends_at timestamptz not null,
  departure text not null check (departure ~ '^[A-Z0-9]{4}$'),
  active boolean not null default true,
  declared_at timestamptz not null default now(),
  check (isfinite(starts_at) and isfinite(ends_at) and ends_at > starts_at and ends_at <= starts_at + interval '24 hours'),
  exclude using gist (pilot_id with =, tstzrange(starts_at,ends_at,'[)') with &&) where (active)
);
create table if not exists public.lat_assign_qualifications (
  pilot_id uuid not null references public.pilots(id) on delete cascade,
  aircraft_type text not null check (aircraft_type in ('A319','A320','A321','A359','B738','B38M','B77W')),
  active boolean not null default true,
  validated_at timestamptz not null default now(),
  validated_by uuid references public.pilots(id) on delete set null,
  primary key (pilot_id,aircraft_type)
);
create table if not exists public.lat_assignments (
  -- Le numéro du programme est sa clé existante ; une occurrence par date de départ UTC.
  flight_number text not null check (flight_number ~ '^LAT[0-9]{2,4}[A-Z]?$'),
  departure_date date not null,
  departure text not null check (departure ~ '^[A-Z0-9]{4}$'),
  arrival text not null check (arrival ~ '^[A-Z0-9]{4}$' and arrival <> departure),
  aircraft_type text not null check (aircraft_type in ('A319','A320','A321','A359','B738','B38M','B77W')),
  dep_at timestamptz not null, arr_at timestamptz not null,
  occupied_from timestamptz not null, occupied_until timestamptz not null,
  reg text not null references public.aircraft_state(reg),
  pilot_id uuid not null references public.pilots(id) on delete cascade,
  availability_id bigint not null references public.lat_assign_availability(id) on delete cascade,
  state_at timestamptz not null, programme_at timestamptz not null, qualification_at timestamptz not null,
  state text not null default 'planned' check (state in ('planned','released')),
  assigned_at timestamptz not null default now(),
  assigned_by uuid references public.pilots(id) on delete set null,
  released_at timestamptz,
  primary key (flight_number, departure_date),
  check (isfinite(dep_at) and isfinite(arr_at) and isfinite(occupied_from) and isfinite(occupied_until)
    and (dep_at at time zone 'UTC')::date=departure_date and arr_at>dep_at
    and occupied_from<=dep_at-interval '45 minutes' and occupied_until>=arr_at+interval '45 minutes'),
  exclude using gist (reg with =, tstzrange(occupied_from,occupied_until,'[)') with &&) where (state='planned'),
  exclude using gist (pilot_id with =, tstzrange(occupied_from,occupied_until,'[)') with &&) where (state='planned')
);
-- Les indicatifs LAT0101/LAT101 sont ambigus, pas deux vols à inventer.
create unique index if not exists lat_assign_occurrence_normalized_active
 on public.lat_assignments ((regexp_replace(flight_number,'^LAT0+','LAT')),departure_date) where state='planned';
alter table public.lat_assign_availability enable row level security;
alter table public.lat_assign_qualifications enable row level security;
alter table public.lat_assignments enable row level security;
-- Pas de policy de lecture directe : toutes les consultations passent par des RPC à portée limitée.
revoke all on public.lat_assign_availability,public.lat_assign_qualifications,public.lat_assignments from public,anon,authenticated;
revoke all on sequence public.lat_assign_availability_id_seq from public,anon,authenticated;

create or replace function public.lat_assign_actor(p_actor uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.pilots p join public.tracker_pilots t on t.pilot_id=p.id
 where p.id=p_actor and not p.banned and (p.is_admin or t.state='active'))
$$;
create or replace function public.lat_assign_direction() returns boolean
language sql stable security definer set search_path='' as $$
 select public.lat_assign_actor(auth.uid()) and public.is_admin()
$$;
create or replace function public.lat_assign_matricule(p_actor uuid) returns text
language sql stable security definer set search_path='' as $$
 select 'LAT'||lpad(t.number::text,greatest(3,length(t.number::text)),'0')
 from public.tracker_pilots t where t.pilot_id=p_actor
$$;

-- Déclaration volontaire par le pilote uniquement ; aucune création par la Direction.
create or replace function public.lat_assign_available(p_start timestamptz,p_end timestamptz,p_departure text) returns bigint
language plpgsql security definer set search_path='' as $$
declare v_id bigint; v_dep text:=upper(trim(p_departure));
begin
 if not public.lat_assign_actor(auth.uid()) then raise exception 'PILOTE_NON_AUTORISE' using errcode='42501';end if;
 if p_start is null or p_end is null or not isfinite(p_start) or not isfinite(p_end)
   or p_start<now() or p_end<=p_start or p_end>p_start+interval '24 hours'
   or p_end>now()+interval '14 days' or v_dep is null or v_dep !~ '^[A-Z0-9]{4}$' then
   raise exception 'CRENEAU_INVALIDE' using errcode='22023';end if;
 if (select count(*) from public.lat_assign_availability where pilot_id=auth.uid() and active and ends_at>now())>=30 then
   raise exception 'TROP_DE_CRENEAUX' using errcode='22023';end if;
 insert into public.lat_assign_availability(pilot_id,starts_at,ends_at,departure) values(auth.uid(),p_start,p_end,v_dep) returning id into v_id;
 return v_id;
end $$;
create or replace function public.lat_assign_withdraw(p_id bigint) returns boolean
language plpgsql security definer set search_path='' as $$
begin
 if not public.lat_assign_actor(auth.uid()) then raise exception 'PILOTE_NON_AUTORISE' using errcode='42501';end if;
 update public.lat_assign_availability set active=false where id=p_id and pilot_id=auth.uid() and active;
 return found;
end $$;
create or replace function public.lat_assign_qualify(p_matricule text,p_type text,p_active boolean) returns boolean
language plpgsql security definer set search_path='' as $$
declare v_pilot uuid;
begin
 if not public.lat_assign_direction() then raise exception 'DIRECTION_SEULEMENT' using errcode='42501';end if;
 if p_matricule is null or p_matricule !~ '^LAT[0-9]{3,19}$' or p_type is null
   or p_type not in ('A319','A320','A321','A359','B738','B38M','B77W') or p_active is null then
   raise exception 'QUALIFICATION_INVALIDE' using errcode='22023';end if;
 select t.pilot_id into v_pilot from public.tracker_pilots t where public.lat_assign_matricule(t.pilot_id)=p_matricule;
 if v_pilot is null or not public.lat_assign_actor(v_pilot) then raise exception 'PILOTE_NON_AUTORISE' using errcode='42501';end if;
 insert into public.lat_assign_qualifications(pilot_id,aircraft_type,active,validated_by)
 values(v_pilot,p_type,p_active,auth.uid())
 on conflict(pilot_id,aircraft_type) do update set active=excluded.active,validated_at=now(),validated_by=excluded.validated_by;
 return true;
end $$;

-- Une affectation n'est jamais une preuve de position ou de vol accompli. Réévaluer
-- avant de réserver ; l'autorisation de prise de l'avion continue d'utiliser take_aircraft.
create or replace function public.lat_assign_review(a public.lat_assignments) returns boolean
language sql stable security definer set search_path='' as $$
 select a.state='planned' and (
  not public.lat_assign_actor(a.pilot_id)
  or not exists(select 1 from public.lat_assign_availability v where v.id=a.availability_id and v.pilot_id=a.pilot_id and v.active
    and v.departure=a.departure and v.starts_at<=a.occupied_from and v.ends_at>=a.occupied_until)
  or not exists(select 1 from public.lat_assign_qualifications q where q.pilot_id=a.pilot_id and q.aircraft_type=a.aircraft_type and q.active)
  or not exists(select 1 from public.company_flights f where f.number=a.flight_number and f.active and f.updated_at=a.programme_at
     and extract(isodow from a.departure_date)::smallint=any(f.days))
  or exists(select 1 from public.company_flights f2 where f2.active and f2.number<>a.flight_number
    and extract(isodow from a.departure_date)::smallint=any(f2.days)
    and regexp_replace(f2.number,'^LAT0+','LAT')=regexp_replace(a.flight_number,'^LAT0+','LAT'))
  or not exists(select 1 from public.aircraft_state s where s.reg=a.reg and s.active and s.type=a.aircraft_type
    and s.location=a.departure and s.condition>=60 and s.pending_maint=0 and not s.pending_hard and s.since_check>=0
    and s.since_check+ceil(extract(epoch from (a.arr_at-a.dep_at))/60)::integer <9000
    and s.updated_at between now()-interval '24 hours' and now()+interval '15 seconds')
  or exists(select 1 from public.aircraft_bookings b where b.until>now() and (b.reg=a.reg or b.user_id=a.pilot_id)
    and (b.kind<>'vol' or b.user_id<>a.pilot_id or b.reg<>a.reg))
 )
$$;

create or replace function public.lat_assign_portal() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare v_me uuid:=auth.uid(); v_admin boolean; v_out jsonb;
begin
 if not public.lat_assign_actor(v_me) then raise exception 'PILOTE_NON_AUTORISE' using errcode='42501';end if;
 v_admin:=public.lat_assign_direction();
 select jsonb_build_object('admin',v_admin,
  'availability',coalesce((select jsonb_agg(jsonb_build_object('id',v.id,'starts_at',v.starts_at,'ends_at',v.ends_at,'departure',v.departure,'active',v.active) order by v.starts_at)
    from public.lat_assign_availability v where v.pilot_id=v_me and v.ends_at>now()-interval '1 day'),'[]'::jsonb),
  'qualifications',coalesce((select jsonb_agg(jsonb_build_object('type',q.aircraft_type,'active',q.active,'validated_at',q.validated_at) order by q.aircraft_type)
    from public.lat_assign_qualifications q where q.pilot_id=v_me),'[]'::jsonb),
  'assignments',coalesce((select jsonb_agg(jsonb_build_object('flight',a.flight_number,'date',a.departure_date,'dep_at',a.dep_at,'arr_at',a.arr_at,'departure',a.departure,'arrival',a.arrival,
    'reg',a.reg,'type',a.aircraft_type,'state',a.state,'review',case when a.dep_at>now() then public.lat_assign_review(a) else null end) order by a.dep_at)
    from public.lat_assignments a where a.pilot_id=v_me and a.arr_at>now()-interval '1 day'),'[]'::jsonb)) into v_out;
 if v_admin then
   -- Pas d'UUID, de GPS ni de statut de présence. Qualification Direction explicite.
   v_out:=v_out||jsonb_build_object('pilots',coalesce((select jsonb_agg(jsonb_build_object('matricule',public.lat_assign_matricule(p.id),'pseudo',p.pseudo,
     'qualified',coalesce((select jsonb_agg(q.aircraft_type order by q.aircraft_type) from public.lat_assign_qualifications q where q.pilot_id=p.id and q.active),'[]'::jsonb))
     order by t.number) from public.pilots p join public.tracker_pilots t on t.pilot_id=p.id where public.lat_assign_actor(p.id)),'[]'::jsonb),
      'opted_in',coalesce((select jsonb_agg(jsonb_build_object('matricule',public.lat_assign_matricule(v.pilot_id),'departure',v.departure,'starts_at',v.starts_at,'ends_at',v.ends_at)
      order by v.starts_at) from public.lat_assign_availability v where v.active and v.ends_at>now() and public.lat_assign_actor(v.pilot_id)),'[]'::jsonb),
      'planned',coalesce((select jsonb_agg(jsonb_build_object('flight',a.flight_number,'date',a.departure_date,'dep_at',a.dep_at,'arr_at',a.arr_at,'departure',a.departure,'arrival',a.arrival,'reg',a.reg,'pilot',public.lat_assign_matricule(a.pilot_id),'review',public.lat_assign_review(a)) order by a.dep_at)
        from public.lat_assignments a where a.state='planned' and a.dep_at>now()),'[]'::jsonb));
 end if;
 return v_out;
end $$;

-- Prévisualisation déterministe des seules occurrences du programme, sans mutation.
-- La disponibilité du pilote est déclarative ; la présence live client n'est pas
-- une preuve de disponibilité. Le hangar fournit la position enregistrée, pas GPS.
create or replace function public.lat_assign_preview(p_day date) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
 f record; old_plan public.lat_assignments; ac record; crew record;
 v_today date:=(now() at time zone 'UTC')::date;
 v_depart timestamptz; v_arrive timestamptz; v_begin timestamptz; v_end timestamptz; v_turn integer;
 v_rows jsonb:='[]'; v_row jsonb; used_regs text[]:='{}'; used_pilots uuid[]:='{}';
begin
 if not public.lat_assign_direction() then raise exception 'DIRECTION_SEULEMENT' using errcode='42501';end if;
 if p_day is null or p_day<v_today or p_day>v_today+1 then raise exception 'DATE_UTC_INVALIDE' using errcode='22023';end if;
 if (select count(*) from public.company_flights where active and extract(isodow from p_day)::smallint=any(days))>1000 then
    raise exception 'PROGRAMME_TROP_VOLUMINEUX' using errcode='22023';end if;
 for f in select * from public.company_flights where active and extract(isodow from p_day)::smallint=any(days) order by dep_utc,number loop
  v_depart:=(p_day+f.dep_utc::time) at time zone 'UTC';v_arrive:=v_depart+make_interval(mins=>f.block_min);
  v_turn:=greatest(45,30+10*ceil(f.block_min/60.0)::integer,case when f.aircraft_type in ('A359','B77W') then 120 else 45 end);
  v_begin:=v_depart-interval '45 minutes';v_end:=v_arrive+make_interval(mins=>v_turn);
  v_row:=jsonb_build_object('flight',f.number,'date',p_day,'departure',f.dep_airport,'arrival',f.arr_airport,'type',f.aircraft_type,'dep_at',v_depart,'arr_at',v_arrive,'occupied_from',v_begin,'occupied_until',v_end,'programme_at',f.updated_at);
  select * into old_plan from public.lat_assignments a where a.flight_number=f.number and a.departure_date=p_day and a.state='planned';
  if found then
    v_row:=v_row||jsonb_build_object('status','planned','reg',old_plan.reg,'pilot',public.lat_assign_matricule(old_plan.pilot_id),'review',public.lat_assign_review(old_plan),
      'planned_dep_at',old_plan.dep_at,'planned_arr_at',old_plan.arr_at,'planned_departure',old_plan.departure,'planned_arrival',old_plan.arrival);
  elsif exists(select 1 from public.company_flights f2 where f2.active and f2.number<>f.number
     and extract(isodow from p_day)::smallint=any(f2.days)
     and regexp_replace(f2.number,'^LAT0+','LAT')=regexp_replace(f.number,'^LAT0+','LAT')) then
    v_row:=v_row||jsonb_build_object('status','unassigned','reason','PROGRAMME_AMBIGU');
  elsif v_begin<=now() then
    v_row:=v_row||jsonb_build_object('status','unassigned','reason','CRENEAU_DEJA_COMMENCE');
  else
    select s.reg,s.updated_at into ac from public.aircraft_state s
    where s.active and s.type=f.aircraft_type and s.location=f.dep_airport and s.condition>=60
     and s.since_check>=0 and s.since_check+f.block_min<9000 and s.pending_maint=0 and not s.pending_hard
     and s.updated_at between now()-interval '24 hours' and now()+interval '15 seconds'
     and not(s.reg=any(used_regs))
     and not exists(select 1 from public.aircraft_bookings b where b.reg=s.reg and b.until>now())
     and not exists(select 1 from public.lat_assignments a where a.reg=s.reg and a.state='planned'
       and (a.occupied_until>now() or a.arr_at>=s.updated_at))
    order by s.reg limit 1;
    if not found then
      v_row:=v_row||jsonb_build_object('status','unassigned','reason','AVION_NON_CONFIRME');
    else
      select v.id,v.pilot_id,q.validated_at,public.lat_assign_matricule(v.pilot_id) as matricule into crew
      from public.lat_assign_availability v join public.lat_assign_qualifications q on q.pilot_id=v.pilot_id and q.aircraft_type=f.aircraft_type
      join public.tracker_pilots t on t.pilot_id=v.pilot_id
      where v.active and q.active and public.lat_assign_actor(v.pilot_id)
        and v.departure=f.dep_airport and v.starts_at<=v_begin and v.ends_at>=v_end
        and not(v.pilot_id=any(used_pilots))
        and not exists(select 1 from public.aircraft_bookings b where b.user_id=v.pilot_id and b.until>now() and b.kind='vol')
        and not exists(select 1 from public.lat_assignments a where a.pilot_id=v.pilot_id and a.state='planned' and a.occupied_until>now())
      order by t.number,v.starts_at,v.id limit 1;
      if not found then v_row:=v_row||jsonb_build_object('status','unassigned','reason','PILOTE_NON_CONFIRME');
      else
        used_regs:=array_append(used_regs,ac.reg);used_pilots:=array_append(used_pilots,crew.pilot_id);
        v_row:=v_row||jsonb_build_object('status','candidate','reg',ac.reg,'pilot',crew.matricule,
          'availability_id',crew.id,'state_at',ac.updated_at,'qualification_at',crew.validated_at);
      end if;
    end if;
  end if;
  v_rows:=v_rows||jsonb_build_array(v_row);
 end loop;
 return jsonb_build_object('date',p_day,'policy','position_enregistree_24h_sans_rotation_previsionnelle_v1','rows',v_rows);
end $$;

-- Confirmation atomique : comparer exactement la prévisualisation recalculée.
-- NOWAIT évite les blocages en croix avec les RPC historiques, dont on conserve
-- les mouvements et la maintenance ; un conflit force une nouvelle lecture.
create or replace function public.lat_assign_commit(p_day date,p_expected jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare plan jsonb; e jsonb; v_pilot uuid; n integer:=0;
begin
 if not public.lat_assign_direction() then raise exception 'DIRECTION_SEULEMENT' using errcode='42501';end if;
 if current_setting('transaction_isolation')<>'read committed' then raise exception 'ISOLATION_NON_SUPPORTEE' using errcode='40001';end if;
 if p_expected is null or pg_column_size(p_expected)>2000000 then raise exception 'APERCU_INVALIDE' using errcode='22023';end if;
 lock table public.company_flights,public.pilots,public.tracker_pilots,public.aircraft_state,public.aircraft_bookings,
  public.lat_assign_availability,public.lat_assign_qualifications,public.lat_assignments in share row exclusive mode nowait;
 if not public.lat_assign_direction() then raise exception 'DIRECTION_SEULEMENT' using errcode='42501';end if;
 plan:=public.lat_assign_preview(p_day);
 if plan is distinct from p_expected then raise exception 'APERCU_MODIFIE_RECALCULER' using errcode='40001';end if;
 for e in select value from jsonb_array_elements(plan->'rows') where value->>'status'='candidate' loop
  select t.pilot_id into strict v_pilot from public.tracker_pilots t where public.lat_assign_matricule(t.pilot_id)=e->>'pilot';
  insert into public.lat_assignments(flight_number,departure_date,departure,arrival,aircraft_type,dep_at,arr_at,occupied_from,occupied_until,
   reg,pilot_id,availability_id,state_at,programme_at,qualification_at,state,assigned_by)
  values(e->>'flight',p_day,e->>'departure',e->>'arrival',e->>'type',(e->>'dep_at')::timestamptz,(e->>'arr_at')::timestamptz,
   (e->>'occupied_from')::timestamptz,(e->>'occupied_until')::timestamptz,e->>'reg',v_pilot,(e->>'availability_id')::bigint,
   (e->>'state_at')::timestamptz,(e->>'programme_at')::timestamptz,(e->>'qualification_at')::timestamptz,'planned',auth.uid())
  on conflict(flight_number,departure_date) do update set departure=excluded.departure,arrival=excluded.arrival,aircraft_type=excluded.aircraft_type,
   dep_at=excluded.dep_at,arr_at=excluded.arr_at,occupied_from=excluded.occupied_from,occupied_until=excluded.occupied_until,
   reg=excluded.reg,pilot_id=excluded.pilot_id,availability_id=excluded.availability_id,state_at=excluded.state_at,
   programme_at=excluded.programme_at,qualification_at=excluded.qualification_at,state='planned',assigned_at=now(),assigned_by=auth.uid(),released_at=null
  where public.lat_assignments.state='released';
  if not found then raise exception 'APERCU_MODIFIE_RECALCULER' using errcode='40001';end if;
  n:=n+1;
 end loop;
 return jsonb_build_object('assigned',n,'date',p_day,'status','planned');
end $$;
create or replace function public.lat_assign_release(p_flight text,p_day date) returns boolean
language plpgsql security definer set search_path='' as $$
begin
 if not public.lat_assign_direction() then raise exception 'DIRECTION_SEULEMENT' using errcode='42501';end if;
 -- Retirer seulement l'affectation future, pas le vol du programme, ni une réservation existante.
 update public.lat_assignments set state='released',released_at=now()
 where flight_number=p_flight and departure_date=p_day and state='planned' and dep_at>now();
 return found;
end $$;

-- Les anciens RPC restent inchangés. Leurs réservations de vol ne peuvent
-- chevaucher une affectation active incompatible (avion OU pilote).
-- Maintenance/libération/fin de vol ne sont jamais bloquées par ce trigger.
create or replace function public.lat_assign_booking_guard() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.kind='vol' and new.until>greatest(new.taken_at,now()) then
  if exists(select 1 from public.lat_assignments a where a.state='planned' and a.occupied_until>now()
   and (a.reg=new.reg or a.pilot_id=new.user_id) and (a.reg<>new.reg or a.pilot_id<>new.user_id)
   and tstzrange(a.occupied_from,a.occupied_until,'[)')&&tstzrange(greatest(new.taken_at,now()),new.until,'[)')) then
    raise exception 'AFFECTATION_PLANIFIEE_CONFLIT' using errcode='23P01';
  end if;
 end if;
 return new;
end $$;
drop trigger if exists lat_assign_booking_guard on public.aircraft_bookings;
create trigger lat_assign_booking_guard before insert or update on public.aircraft_bookings
 for each row execute function public.lat_assign_booking_guard();

revoke all on function public.lat_assign_actor(uuid),public.lat_assign_direction(),public.lat_assign_matricule(uuid),
 public.lat_assign_review(public.lat_assignments),public.lat_assign_booking_guard() from public,anon,authenticated;
revoke all on function public.lat_assign_available(timestamptz,timestamptz,text),public.lat_assign_withdraw(bigint),
 public.lat_assign_qualify(text,text,boolean),public.lat_assign_portal(),public.lat_assign_preview(date),
 public.lat_assign_commit(date,jsonb),public.lat_assign_release(text,date) from public,anon,authenticated;
grant execute on function public.lat_assign_available(timestamptz,timestamptz,text),public.lat_assign_withdraw(bigint),
 public.lat_assign_qualify(text,text,boolean),public.lat_assign_portal(),public.lat_assign_preview(date),
 public.lat_assign_commit(date,jsonb),public.lat_assign_release(text,date) to authenticated;
commit;