\set ON_ERROR_STOP on
\ir discord-official-board-postgres.sql
-- The existing Discord worker has exactly one confirmed target, in mocked service.
select set_config('fixture.discord_calls_before',(select count(*)::text from public.mock_discord_calls),false);
\ir ../supabase/discord-departures-board.sql
\ir ../supabase/discord-departures-board.sql
do $$declare b jsonb; desc_text text;begin
 if (select count(*) from public.mock_discord_calls)<>current_setting('fixture.discord_calls_before')::int then raise exception 'Installation posted to Discord';end if;
 if (select count(*) from cron.job)<>1 then raise exception 'Cron duplicated';end if;
 b:=public.lat_discord_board_body(now());desc_text:=b#>>'{embeds,0,description}';
 if b#>>'{embeds,0,title}' not like '%DÉPARTS%' or desc_text not like '%DÉP%ARR%VOL%TRAJET%TYPE%IMMAT.%ÉTAT%' then raise exception 'Tableau illisible %',b;end if;
 if desc_text not like '%LAT9799%LFPG→LFBO%A320%F-DBRD%ARRIVÉ%' or desc_text like '%LAT9797%' or position('Privé' in desc_text)>0 or position('@everyone' in desc_text)>0 or position('00000000-0000' in desc_text)>0 then raise exception 'Statut, archive or privacy failed';end if;
 if jsonb_array_length(b->'embeds')<>1 or b#>'{allowed_mentions,parse}'<>'[]'::jsonb or char_length(desc_text)>4096 then raise exception 'Invalid single embed';end if;
 if public.discord_planning_pump()<>1 then raise exception 'Changed presentation not patched';end if;
 if (select count(*) from public.mock_discord_calls where method='POST')<>1 then raise exception 'Duplicate POST';end if;
 if (select method from public.mock_discord_calls order by id desc limit 1)<>'PATCH' then raise exception 'Not editing existing target';end if;
 if public.discord_planning_pump()<>0 then raise exception 'Duplicate PATCH';end if;
end $$;
-- Future official occurrences and real cancellation; no private data in display.
insert into public.lat_programme_cancellations(departure_date,flight_number,reg,reason,occurrence,aircraft_snapshot) values((now() at time zone 'UTC')::date,'LAT9796','F-DBRD','future',jsonb_build_object('departure','LFBO','arrival','LFPG','dep_at',now()+interval '2 hours','arr_at',now()+interval '3 hours 15 minutes','aircraft_type','A320'),'{}');
do $$declare desc_text text:=public.lat_discord_board_body(now())#>>'{embeds,0,description}';begin
 if desc_text not like '%LAT9796%LFBO→LFPG%A320%F-DBRD%ANNULÉ%' or position('LAT9799' in desc_text)>position('LAT9796' in desc_text) then raise exception 'Order/cancel status failed %',desc_text;end if;
 if public.discord_planning_pump()<>1 or (select count(*) from public.mock_discord_calls where method='POST')<>1 then raise exception 'New status must patch one target';end if;
 if public.discord_planning_pump()<>0 then raise exception 'No-change spam';end if;
end $$;
-- Group by actual aircraft family, even when another model departs earlier.
insert into public.lat_programme_cancellations(departure_date,flight_number,reg,reason,occurrence,aircraft_snapshot) values
((now() at time zone 'UTC')::date,'LAT9795','F-DBRD','fixture',jsonb_build_object('departure','LFPG','arrival','KJFK','dep_at',now()+interval '1 hour','arr_at',now()+interval '9 hours','aircraft_type','A359'),'{}'),
((now() at time zone 'UTC')::date,'LAT9794','F-DBRD','fixture',jsonb_build_object('departure','LFPG','arrival','EDDB','dep_at',now()+interval '30 minutes','arr_at',now()+interval '2 hours','aircraft_type','B38M'),'{}');
do $declare msg text:=public.lat_discord_board_body(now())#>>'{embeds,0,description}';begin
 if position('AIRBUS A320' in msg)=0 or position('AIRBUS A350-900' in msg)=0 or position('BOEING 737 MAX 8' in msg)=0 or position('LAT9799' in msg)>position('LAT9796' in msg) or position('LAT9796' in msg)>position('AIRBUS A350-900' in msg) or position('LAT9795' in msg)>position('BOEING 737 MAX 8' in msg) or msg not like '%AIRBUS A350-900%LAT9795%A359%' or msg not like '%BOEING 737 MAX 8%LAT9794%B38M%' then raise exception 'Regroupement par modèle incorrect %',msg;end if;
 if public.discord_planning_pump()<>1 or (select count(*) from public.mock_discord_calls where method='POST')<>1 then raise exception 'Groupes must patch existing board';end if;
end $;
-- A new/replaced daily board never invents flights when no programme exists.
do $$declare msg text:=public.lat_discord_board_body(now()+interval '5 years')#>>'{embeds,0,description}';begin
 if msg not like '%Aucun secteur officiel confirmé%' or msg like '%LAT9799%' then raise exception 'Empty date fabricated flights';end if;
end $$;
select public.lat_discord_board_body(now())#>>'{embeds,0,description}' as exemple_fixture;
\echo PASS tableau compact, statuts exacts, ordre UTC, pas de doublon Discord, aucune donnée ou webhook changé, installation sans réseau.
