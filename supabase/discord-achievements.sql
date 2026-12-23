-- Migration facultative, après discord.sql, discord-flotte.sql et tracker-pilots.sql.
-- Ne publie rien lors de l'installation. Créer le webhook du salon #succès côté Discord,
-- puis ajouter son URL dans discord_webhooks kind='succes' via le SQL Editor privé.
-- Ne jamais mettre une URL de webhook dans le client ou dans un dépôt.
begin;
alter table public.discord_webhooks drop constraint if exists discord_webhooks_kind_check;
alter table public.discord_webhooks add constraint discord_webhooks_kind_check
  check (kind in ('vols','rapports','planning','flotte','succes'));

create table if not exists public.discord_achievement_posts(
  pilot_id uuid not null references public.pilots(id) on delete cascade,
  achievement_id text not null,
  status text not null check(status in ('pending','sent','retry','uncertain')),
  request_id bigint,
  requested_at timestamptz not null default now(),
  primary key(pilot_id,achievement_id)
);
alter table public.discord_achievement_posts enable row level security;
revoke all on public.discord_achievement_posts from public,anon,authenticated;

-- Catalogue fermé : aucune chaîne ou mention fournie par le client n'est publiée.
create or replace function public.discord_achievement_catalog()
returns table(id text,title text) language sql immutable set search_path='' as $$
  values
      ('TFFR', 'FMEE SOCA'),
      ('premier-vol', '🛫 Premier envol'),
      ('premier-lat', '🇫🇷 Aux couleurs de la compagnie'),
      ('premier-a320', '✈️ Bienvenue sur A320'),
      ('premier-777', '🛩️ Le géant des mers'),
      ('vols-10', '📒 Habitué des pistes'),
      ('vols-50', '📗 Pilote de ligne'),
      ('vols-100', '📘 Centurion'),
      ('heures-10', '⏱️ 10 heures de vol'),
      ('heures-100', '⌛ 100 heures de vol'),
      ('heures-500', '🏅 500 heures de vol'),
      ('vols-lat-25', '🎖️ Pilier de la compagnie'),
      ('velours', '🪶 Toucher de velours'),
      ('velours-10', '🧈 Maître du kiss landing'),
      ('serie-douce', '🎯 Série parfaite'),
      ('dest-5', '📍 Globe-trotter'),
      ('dest-20', '🗺️ Grand voyageur'),
      ('tour-de-france', '🥖 Tour de France'),
      ('long-courrier', '🌍 Long-courrier'),
      ('atlantique', '🌊 Traversée de l’Atlantique'),
      ('outre-mer', '🏝️ Cap sur l’outre-mer'),
      ('orient', '🌏 Vers l’Orient'),
      ('250kt', '🐢 Respect des 250 kt'),
      ('roulage', '🚦 Roulage prudent'),
      ('a-l-heure', '⏱️ À l’heure'),
      ('horloge', '🕰️ Horloge suisse'),
      ('rotation', '🔁 Rotation complète'),
      ('marathon', '🏃 Marathon des airs'),
      ('nuit', '🌙 Oiseau de nuit'),
      ('hub-retour', '🏠 Retour à la maison'),
      ('hub-rotation', '🔁 Rotation du hub'),
      ('hub-25', '🗼 Enfant du hub'),
      ('hub-100', '🏛️ Pilier du hub'),
      ('mission-1', '📋 Mission accomplie'),
      ('mission-10', '🗂️ Pilote de confiance'),
      ('grade-po', '⭐ Premier Officier'),
      ('grade-cdb', '👨‍✈️ Commandant de bord')
$$;
revoke all on function public.discord_achievement_catalog() from public,anon,authenticated;

-- Seuls les critères réellement disponibles dans le journal commun sont corroborés.
-- Les autres succès (missions, grade, vitesse, heure locale etc.) sont calculés
-- sur les rapports personnels locaux par le Tracker ; ils restent déclaratifs.
create or replace function public.discord_achievement_proof(p_user uuid,p_id text)
returns jsonb language sql stable set search_path='' as $$
  with l as (
    select upper(btrim(flight_number)) flight_number, upper(btrim(aircraft_type)) aircraft_type,
      upper(btrim(dep)) dep, upper(btrim(arr)) arr, flight_min, landing_rate,on_time
    from public.company_flight_log where user_id=p_user
  ), counts as (
    select case p_id
      when 'premier-vol' then count(*)
      when 'premier-lat' then count(*) filter(where flight_number ~ '^LAT[0-9]')
      when 'premier-a320' then count(*) filter(where aircraft_type ~ 'A320|A20N|A32')
      when 'premier-777' then count(*) filter(where aircraft_type ~ 'B77W|777')
      when 'vols-10' then count(*)
      when 'vols-50' then count(*)
      when 'vols-100' then count(*)
      when 'heures-10' then coalesce(sum(flight_min),0)/60
      when 'heures-100' then coalesce(sum(flight_min),0)/60
      when 'heures-500' then coalesce(sum(flight_min),0)/60
      when 'vols-lat-25' then count(*) filter(where flight_number ~ '^LAT[0-9]')
      when 'velours' then count(*) filter(where landing_rate is not null and abs(landing_rate)<=100)
      when 'velours-10' then count(*) filter(where landing_rate is not null and abs(landing_rate)<=100)
      when 'dest-5' then count(distinct arr)
      when 'dest-20' then count(distinct arr)
      when 'tour-de-france' then count(distinct arr) filter(where arr ~ '^LF')
      when 'a-l-heure' then count(*) filter(where on_time is true)
      when 'horloge' then count(*) filter(where on_time is true)
      when 'orient' then count(*) filter(where arr ~ '^[RVWZO]')
      when 'outre-mer' then count(*) filter(where dep in ('TFFR','TFFF','FMEE','SOCA','NTAA','TFFJ','FMCZ','LFVP') or arr in ('TFFR','TFFF','FMEE','SOCA','NTAA','TFFJ','FMCZ','LFVP'))
      else count(*) end value,
    case p_id when 'vols-10' then 10 when 'vols-50' then 50 when 'vols-100' then 100 when 'heures-10' then 10 when 'heures-100' then 100 when 'heures-500' then 500 when 'vols-lat-25' then 25 when 'velours-10' then 10 when 'dest-5' then 5 when 'dest-20' then 20 when 'tour-de-france' then 8 when 'horloge' then 10
      else 1 end target,
    case when p_id in ('premier-vol','premier-lat','premier-a320','premier-777','vols-10','vols-50','vols-100','heures-10','heures-100','heures-500','vols-lat-25','velours','velours-10','dest-5','dest-20','tour-de-france','a-l-heure','horloge','orient','outre-mer') then 'journal' else 'local' end kind
    from l
  )
  select jsonb_build_object('kind',kind,'value',greatest(0,least(value,target)),'target',target,'eligible',value>=target) from counts
$$;
revoke all on function public.discord_achievement_proof(uuid,text) from public,anon,authenticated;
create or replace function public.discord_achievement_evidence(p_user uuid,p_id text)
returns boolean language sql stable set search_path='' as $$
  select (public.discord_achievement_proof(p_user,p_id)->>'eligible')::boolean
$$;
revoke all on function public.discord_achievement_evidence(uuid,text) from public,anon,authenticated;

-- Envoi groupé, une fois maximum par badge/pilote. L'état envoyé n'est
-- enregistré qu'après le vrai HTTP 2xx. Timeout/5xx ambigu : pas de doublon
-- automatique ; diagnostic administrateur nécessaire. 429/4xx = retry.
create or replace function public.discord_achievements(p_ids text[],p_matricule text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  who uuid:=auth.uid(); pilot public.pilots%rowtype;
  hook text; item record; ledger record; resp record; request bigint;
  statuses jsonb:='{}'; proofs jsonb:='{}'; proof jsonb; batch text[]:='{}'; lines text[]:='{}'; next_state text;
begin
  if who is null or coalesce(cardinality(p_ids),0)>40 then return jsonb_build_object('error','requête invalide'); end if;
  select * into pilot from public.pilots where id=who;
  if pilot.id is null or coalesce(pilot.banned,false) or not exists(
    select 1 from public.tracker_pilots t where t.pilot_id=who and (t.state='active' or pilot.is_admin) and 'LAT'||lpad(t.number::text,greatest(3,length(t.number::text)),'0')=p_matricule)
  then return jsonb_build_object('error','pilote non autorisé'); end if;
  perform pg_advisory_xact_lock(hashtext(who::text)::bigint);
  select url into hook from public.discord_webhooks where kind='succes';
  -- Rejeter URL non standard ou paramètre : aucun endpoint arbitraire.
  if hook is not null and hook !~ '^https://(discord\.com|discordapp\.com|ptb\.discord\.com|canary\.discord\.com)/api/webhooks/[0-9]+/[A-Za-z0-9_-]+$' then hook:=null; end if;
  for item in select distinct i.id,c.title from unnest(coalesce(p_ids,'{}')) i(id)
    left join public.discord_achievement_catalog() c on c.id=i.id
    where i.id is not null and length(i.id)<=40
  loop
    if item.title is null then statuses:=statuses||jsonb_build_object(item.id,'invalid');continue; end if;
    proof:=public.discord_achievement_proof(who,item.id); proofs:=proofs||jsonb_build_object(item.id,proof);
    select * into ledger from public.discord_achievement_posts where pilot_id=who and achievement_id=item.id;
    if found then
      next_state:=ledger.status;
      if next_state='pending' then
        select status_code,timed_out,error_msg into resp from net._http_response where id=ledger.request_id;
        if found then
          next_state:=case when resp.status_code between 200 and 299 and not coalesce(resp.timed_out,false) and resp.error_msg is null then 'sent'
            when resp.status_code between 400 and 499 and resp.status_code not in(408) then 'retry' else 'uncertain' end;
        elsif ledger.requested_at<now()-interval '6 hours' then next_state:='uncertain'; end if;
        update public.discord_achievement_posts set status=next_state where pilot_id=who and achievement_id=item.id;
      end if;
      if next_state<>'retry' or ledger.requested_at>now()-interval '2 minutes' then
        statuses:=statuses||jsonb_build_object(item.id,next_state);continue;
      end if;
    end if;
    if not coalesce((proof->>'eligible')::boolean,false) then statuses:=statuses||jsonb_build_object(item.id,'evidence');continue;end if;
    if hook is null then statuses:=statuses||jsonb_build_object(item.id,'no_webhook');continue;end if;
    batch:=array_append(batch,item.id);lines:=array_append(lines,item.title);
  end loop;
  if cardinality(batch)>0 then
    if exists(select 1 from public.discord_achievement_posts where pilot_id=who and requested_at>now()-interval '1 minute') then
      foreach next_state in array batch loop statuses:=statuses||jsonb_build_object(next_state,'retry');end loop;
    else
      request:=net.http_post(url:=hook,params:='{"wait":"true"}'::jsonb,
        body:=jsonb_build_object('username','Les Ailes Tricolores','allowed_mentions','{"parse":[]}'::jsonb,'embeds',jsonb_build_array(
          jsonb_build_object('title','🏆 Succès du Tracker LAT','description','**'||public.discord_clean(pilot.pseudo,32)||E'** a débloqué :\n'||array_to_string(lines,E'\n'),
          'color',660042,'footer',jsonb_build_object('text','Succès déclarés par le Tracker · simulation')))),
        headers:='{"Content-Type":"application/json"}'::jsonb,timeout_milliseconds:=10000);
      foreach next_state in array batch loop
        insert into public.discord_achievement_posts(pilot_id,achievement_id,status,request_id,requested_at)
          values(who,next_state,'pending',request,now())
          on conflict(pilot_id,achievement_id) do update set status='pending',request_id=excluded.request_id,requested_at=excluded.requested_at;
        statuses:=statuses||jsonb_build_object(next_state,'pending');
      end loop;
    end if;
  end if;
  return jsonb_build_object('statuses',statuses,'proofs',proofs);
end $$;
revoke all on function public.discord_achievements(text[],text) from public,anon;
grant execute on function public.discord_achievements(text[],text) to authenticated;
commit;
-- Configuration (à compléter uniquement dans Supabase, jamais dans le code):
-- insert into public.discord_webhooks(kind,url) values('succes','URL_DU_WEBHOOK_DU_SALON')
-- on conflict(kind) do update set url=excluded.url;
