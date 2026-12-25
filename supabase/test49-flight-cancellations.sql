-- Optional Test.49 module: declared cancellations, separate from completed
-- flights, program, reservations, statistics and Discord. Never apply without
-- a verified backup and explicit owner approval.
begin;
do $guard$
begin
 if to_regclass('public.pilots') is null or to_regprocedure('public.lat_assign_actor(uuid)') is null or to_regprocedure('public.lat_assign_direction()') is null or to_regprocedure('public.lat_assign_matricule(uuid)') is null then
  raise exception 'LAT_MODULES_REQUIS';
 end if;
end $guard$;
create table if not exists public.lat_cancelled_flights(
 pilot_id uuid not null references public.pilots(id) on delete cascade,
 event_id uuid not null, declared_at timestamptz not null, received_at timestamptz not null default now(),
 flight_number text check(flight_number is null or flight_number~'^[A-Z0-9]{2,12}$'),
 departure text check(departure is null or departure~'^[A-Z0-9]{4}$'),
 arrival text check(arrival is null or arrival~'^[A-Z0-9]{4}$'),
 reg text check(reg is null or reg~'^[A-Z0-9-]{3,10}$'),
 code text not null check(code in ('SIMULATEUR','CONNEXION','METEO','IMPREVU','AUTRE')),
 detail text not null default '' check(char_length(detail)<=160 and detail!~'[[:cntrl:]]' and (code<>'AUTRE' or (char_length(btrim(detail))>=4 and detail~'[[:alnum:]]'))),
 primary key(pilot_id,event_id)
);
alter table public.lat_cancelled_flights enable row level security;
revoke all on public.lat_cancelled_flights from public,anon,authenticated;
-- Defensive: if a prior private preview overload exists, it must not remain callable.
do $legacy$
begin
 if to_regprocedure('public.lat_cancelled_flight_record(uuid,timestamptz,text,text,text,text,text,text)') is not null then
  execute 'revoke all on function public.lat_cancelled_flight_record(uuid,timestamptz,text,text,text,text,text,text) from public,anon,authenticated';
 end if;
 if to_regprocedure('public.lat_cancelled_flight_direction()') is not null then
  execute 'revoke all on function public.lat_cancelled_flight_direction() from public,anon,authenticated';
 end if;
end $legacy$;
-- The server records only a declaration by the authenticated pilot. It does
-- not attest simulator telemetry or alter an assignment/booking. There is no
-- renderer-supplied pilot ID, no private OFP, no coordinates and no log.
create or replace function public.lat_cancelled_flight_record(
 p_expected_matricule text,p_event_id uuid,p_at timestamptz,p_flight text,p_from text,p_to text,p_reg text,p_code text,p_detail text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); existing public.lat_cancelled_flights; note text:=btrim(p_detail);
begin
 if not public.lat_assign_actor(me) or p_expected_matricule is null or p_expected_matricule!~'^LAT[0-9]{3,19}$' or public.lat_assign_matricule(me) is distinct from p_expected_matricule then raise exception 'PILOTE_NON_AUTORISE' using errcode='42501';end if;
 if p_event_id is null or p_at is null or not isfinite(p_at) or p_at<now()-interval '30 days' or p_at>now()+interval '5 minutes'
  or (p_flight is not null and p_flight!~'^[A-Z0-9]{2,12}$') or (p_from is not null and p_from!~'^[A-Z0-9]{4}$')
  or (p_to is not null and p_to!~'^[A-Z0-9]{4}$') or (p_reg is not null and p_reg!~'^[A-Z0-9-]{3,10}$')
  or p_code is null or p_code not in ('SIMULATEUR','CONNEXION','METEO','IMPREVU','AUTRE') or p_detail is null
  or char_length(p_detail)>160 or p_detail~'[[:cntrl:]]' or (p_code='AUTRE' and (char_length(note)<4 or note!~'[[:alnum:]]'))
 then raise exception 'MOTIF_INVALIDE' using errcode='22023';end if;
 -- Lock per authenticated pilot; duplicate retry is idempotent, no editing.
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(me::text,0));
 select * into existing from public.lat_cancelled_flights where pilot_id=me and event_id=p_event_id;
 if found then
  if (existing.declared_at,existing.flight_number,existing.departure,existing.arrival,existing.reg,existing.code,existing.detail)
    is distinct from (p_at,p_flight,p_from,p_to,p_reg,p_code,note) then
   raise exception 'ANNULATION_DEJA_ENREGISTREE' using errcode='22023';
  end if;
  return jsonb_build_object('id',p_event_id);
 end if;
 if (select count(*) from public.lat_cancelled_flights where pilot_id=me and received_at>=(date_trunc('day',now() at time zone 'UTC') at time zone 'UTC'))>=20 then
  raise exception 'TROP_ANNULATIONS' using errcode='22023';
 end if;
 insert into public.lat_cancelled_flights(pilot_id,event_id,declared_at,flight_number,departure,arrival,reg,code,detail)
 values(me,p_event_id,p_at,p_flight,p_from,p_to,p_reg,p_code,note);
 return jsonb_build_object('id',p_event_id);
end $$;
create or replace function public.lat_cancelled_flight_direction(p_expected_matricule text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare rows jsonb;
begin
 if not public.lat_assign_direction() or p_expected_matricule is null or public.lat_assign_matricule(auth.uid()) is distinct from p_expected_matricule then raise exception 'DIRECTION_SEULEMENT' using errcode='42501';end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',x.event_id,'pilot',public.lat_assign_matricule(x.pilot_id),
 'date',x.declared_at,'flight',x.flight_number,'from',x.departure,'to',x.arrival,'reg',x.reg,'code',x.code,'detail',x.detail)
 order by x.declared_at desc,x.event_id),'[]'::jsonb) into rows
 from (select * from public.lat_cancelled_flights where declared_at>=now()-interval '30 days' order by declared_at desc,event_id limit 100)x;
 return jsonb_build_object('rows',rows);
end $$;
revoke all on function public.lat_cancelled_flight_record(text,uuid,timestamptz,text,text,text,text,text,text),
 public.lat_cancelled_flight_direction(text) from public,anon,authenticated;
grant execute on function public.lat_cancelled_flight_record(text,uuid,timestamptz,text,text,text,text,text,text),public.lat_cancelled_flight_direction(text) to authenticated;
do $verify$
begin
 if has_table_privilege('authenticated','public.lat_cancelled_flights','SELECT') or has_table_privilege('authenticated','public.lat_cancelled_flights','INSERT')
 or has_function_privilege('anon','public.lat_cancelled_flight_record(text,uuid,timestamptz,text,text,text,text,text,text)','execute')
 or has_function_privilege('anon','public.lat_cancelled_flight_direction(text)','execute') then raise exception 'LAT_PRIVILEGES_INCORRECTS'; end if;
end $verify$;
commit;
select 'LAT_TEST49_ANNULATIONS_INSTALLEES' resultat;
