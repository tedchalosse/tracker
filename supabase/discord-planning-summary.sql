-- Résumé compact de la flotte (simulation), à exécuter une fois par Direction
-- après discord-journee.sql et hangar.sql ; ne change aucun webhook/RPC public.
begin;
alter table public.discord_planning_msgs add column if not exists summary_hash text;
alter table public.discord_planning_msgs add column if not exists delete_request_id bigint;
alter table public.discord_planning_msgs add column if not exists delete_requested_at timestamptz;
alter table public.discord_planning_state add column if not exists summary_posted_at timestamptz;
alter table public.discord_planning_state add column if not exists summary_error text;
create or replace function public.discord_planning_summary_body(p_now timestamptz) returns jsonb
language sql stable set search_path = public as $$
with active as (
 select s.reg,s.type,s.location,
 case when s.type is null or s.location is null or s.type not in ('A319','A320','A321','A359','B738','B38M','B77W') or s.location !~ '^[A-Z0-9]{3,4}$' or s.condition is null or s.since_check is null or s.pending_maint is null or s.pending_hard is null then 'unknown'
 when exists(select 1 from public.aircraft_bookings b where b.reg=s.reg and b.until>=p_now) or s.condition<60 or s.since_check>=9000 or s.pending_maint>0 or s.pending_hard then 'unavailable'
 else 'available' end as status
 from public.aircraft_state s where s.active is true
), grouped as (
 select case when type in ('A319','A320','A321','A359','B738','B38M','B77W') then type else 'autres' end as model,
 count(*) total,count(*) filter(where status='available') avail from active group by 1
), raw as (
 select a.reg,a.type,f->>'dep' dep,f->>'arr' arr,
 case when f->>'dep_ms' ~ '^[0-9]{12,14}$' then (f->>'dep_ms')::bigint end dep_ms
 from public.discord_pilot_days d join public.pilots p on p.id=d.pilot_id and not coalesce(p.banned,false)
 cross join lateral jsonb_array_elements(case when jsonb_typeof(d.flights)='array' then d.flights else '[]'::jsonb end) f
 join active a on a.reg=f->>'reg' and a.type=f->>'type' and a.location=f->>'dep' and a.status='available'
 where d.label='Rotations du jour' and d.updated_at between p_now-interval '2 hours' and p_now+interval '1 minute'
 and f->>'arr' ~ '^[A-Z0-9]{3,4}$' and f->>'arr'<>f->>'dep'
 -- Ma journée est personnelle : ne jamais republier ses détails. Seulement propositions génériques.
 and f->>'grp' in (a.reg||' · Court-courrier',a.reg||' · Moyen-courrier',a.reg||' · Long-courrier')
), routes as (
 select distinct on (reg,dep,arr) reg,type,dep,arr,dep_ms from raw
 where dep_ms >= extract(epoch from p_now)*1000 and dep_ms <= extract(epoch from (p_now+interval '24 hours'))*1000
 order by reg,dep,arr,dep_ms
), per_reg as (
 select *,row_number() over(partition by reg order by dep_ms,dep,arr) as n from routes
), per_route as (
 select distinct on (dep,arr) * from per_reg order by dep,arr,n,dep_ms,reg
), selected as (select * from per_route order by n,dep_ms,reg,dep,arr limit 4),
 content as (select
  (select count(*) from active where status='available') || ' avion(s) disponible(s) sur ' || (select count(*) from active) || ' actifs (état du hangar virtuel).'
  || case when exists(select 1 from active where status='unknown') then E'\n' || (select count(*) from active where status='unknown') || ' disponibilité(s) inconnue(s).' else '' end
  || coalesce(E'\n' || (select string_agg(model || ' : ' || avail || '/' || total,' · ' order by model) from grouped),'')
  || E'\n\n**Suggestions de vols (simulation)**\n' || coalesce((select string_agg('• '||dep||' → '||arr||' · '||type||' ('||reg||')',E'\n' order by n,dep_ms,reg,dep,arr) from selected),'Aucune suggestion récente et compatible pour le moment.')
  || E'\n\nOuvre le Tracker › Planning du jour pour les horaires, le planning complet et réserver ton avion. Disponibilité à revérifier avant réservation.' as descr)
select jsonb_build_object('username','Les Ailes Tricolores','allowed_mentions',jsonb_build_object('parse','[]'::jsonb), 'embeds',jsonb_build_array(jsonb_build_object('title','🗓️ Planning du jour · ' || to_char(p_now at time zone 'Europe/Paris','DD/MM/YYYY'),'description',descr,'color',660042))) from content;
$$;
revoke all on function public.discord_planning_summary_body(timestamptz) from public, anon, authenticated;
-- Parser defensif : réponse non-JSON ou ID non valide ne vaut jamais confirmation.
create or replace function public.discord_planning_summary_msgid(p_content text) returns text
language plpgsql immutable set search_path = public as $$
declare mid text;
begin
 mid:=p_content::jsonb->>'id'; if mid ~ '^[0-9]{15,22}$' then return mid; end if; return null;
exception when others then return null;
end $$;
revoke all on function public.discord_planning_summary_msgid(text) from public, anon, authenticated;
create or replace function public.discord_planning_refresh(p_force boolean default false) returns int
language plpgsql security definer set search_path = public, extensions as $$
declare hook text; body jsonb; h text; m record; rid bigint; status integer; resp text; mid text; p_now timestamptz:=now();
  blocked boolean:=false; last_post timestamptz; err text:=null;
begin
  -- A single serializer for the existing cron pump, hourly job and RPC.
  if not pg_try_advisory_xact_lock(861240094::bigint) then return 0; end if;
  select url into hook from public.discord_webhooks where kind='planning'; if hook is null then return 0; end if;
  select summary_posted_at into last_post from public.discord_planning_state where id=1 for update;
  body:=public.discord_planning_summary_body(p_now); h:=md5(body::text);
  delete from public.discord_planning_queue where true; -- old queued lists stop here; no new multiple-message queue
  -- Resolve in-flight sends/deletions before doing anything else. Never assume a timeout means a post failed.
  for m in select * from public.discord_planning_msgs order by request_id loop
    mid:=m.msg_id;
    if mid is null then
      select r.status_code,r.content into status,resp from net._http_response r where r.id=m.request_id;
      if status between 200 and 299 then
        mid:=public.discord_planning_summary_msgid(resp);
        if mid is not null then update public.discord_planning_msgs set msg_id=mid where request_id=m.request_id; end if;
      elsif status in (400,401,403,404,429) then
        -- Definite rejection: no message created. Wait before retrying instead of hammering webhook.
        delete from public.discord_planning_msgs where request_id=m.request_id;
        update public.discord_planning_state set summary_posted_at=greatest(coalesce(summary_posted_at,p_now),p_now+interval '12 minutes') where id=1;
        err:='Envoi refusé par Discord ; nouvelle tentative différée.'; blocked:=true; continue;
      end if;
      if mid is null then
        blocked:=true;
        if m.posted_at<p_now-interval '2 minutes' then err:='Envoi précédent non confirmé ; aucune republication automatique.'; end if;
        continue;
      end if;
    end if;
    if mid !~ '^[0-9]{15,22}$' then blocked:=true; err:='Identifiant du message précédent invalide.'; continue; end if;
    if m.delete_request_id is not null then
      select r.status_code into status from net._http_response r where r.id=m.delete_request_id;
      if status between 200 and 299 or status=404 then
        delete from public.discord_planning_msgs where request_id=m.request_id; continue;
      end if;
      blocked:=true;
      if m.delete_requested_at is null or m.delete_requested_at<p_now-interval '5 minutes' then
        -- Deleting the same known message is idempotent; never post before confirmation.
        rid:=net.http_delete(url:=hook||'/messages/'||mid);
        update public.discord_planning_msgs set delete_request_id=rid,delete_requested_at=p_now where request_id=m.request_id;
        err:='Suppression précédente non confirmée ; vérification différée.';
      end if;
    end if;
  end loop;
  update public.discord_planning_state set refreshed_at=p_now,summary_error=err where id=1;
  if blocked then return 0; end if;
  -- Same compact payload already displayed; no spam even if every pilot submits same proposals.
  if (select count(*) from public.discord_planning_msgs)=1 and exists(select 1 from public.discord_planning_msgs where summary_hash=h and msg_id is not null and delete_request_id is null) then return 0; end if;
  if last_post is not null and last_post>p_now-interval '3 minutes' then return 0; end if;
  if exists(select 1 from public.discord_planning_msgs) then
    for m in select * from public.discord_planning_msgs order by request_id loop
      if m.msg_id !~ '^[0-9]{15,22}$' or m.msg_id is null then return 0; end if;
      rid:=net.http_delete(url:=hook||'/messages/'||m.msg_id);
      update public.discord_planning_msgs set delete_request_id=rid,delete_requested_at=p_now where request_id=m.request_id;
    end loop;
    return 0; -- next minute pump waits for confirmed deletion; no duplicate successor
  end if;
  rid:=net.http_post(url:=hook||'?wait=true',headers:='{"Content-Type":"application/json"}'::jsonb,body:=body);
  insert into public.discord_planning_msgs(request_id,summary_hash) values(rid,h);
  update public.discord_planning_state set summary_posted_at=p_now where id=1;
  return 1;
end $$;
revoke all on function public.discord_planning_refresh(boolean) from public, anon, authenticated;
create or replace function public.discord_planning_pump() returns int
language sql security definer set search_path = public, extensions as $$select public.discord_planning_refresh(false)$$;
revoke all on function public.discord_planning_pump() from public, anon, authenticated;
-- Existing minute pump now recomputes summary from hangar state (bookings/expiry/maintenance/add/move);
-- previous hourly refresh remains compatible. No cron edits necessary.
commit;
