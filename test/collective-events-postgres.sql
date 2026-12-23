\set ON_ERROR_STOP on
do $$begin create role anon;exception when duplicate_object then null;end$$;
do $$begin create role authenticated;exception when duplicate_object then null;end$$;
create schema auth;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('app.test_uid',true),'')::uuid$$;
grant usage on schema auth to authenticated;
grant execute on function auth.uid() to authenticated;
create publication supabase_realtime;
\ir ../supabase/chat.sql
insert into auth.users values ('00000000-0000-0000-0000-000000000001'),('00000000-0000-0000-0000-000000000002'),('00000000-0000-0000-0000-000000000003'),('00000000-0000-0000-0000-000000000004');
insert into public.pilots(id,pseudo,is_admin) values
('00000000-0000-0000-0000-000000000001','Direction',true),
('00000000-0000-0000-0000-000000000002','Pilote A',false),
('00000000-0000-0000-0000-000000000003','Pilote B',false),
('00000000-0000-0000-0000-000000000004','En attente',false);
\ir ../supabase/tracker-pilots.sql
update public.tracker_pilots set state='active' where pilot_id in ('00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000003');
\ir ../supabase/collective-events.sql
\ir ../supabase/collective-events.sql
set role authenticated;
set app.test_uid='00000000-0000-0000-0000-000000000001';
do $$begin
if jsonb_array_length(public.tracker_event_list(auth.uid())->'events')<>0 then raise exception 'Catalogue non vide'; end if;
perform public.tracker_event_publish(auth.uid(),'Vol fixture','LFQQ','LFPG',now()+interval '1 day',now()+interval '25 hours');
perform public.tracker_event_publish(auth.uid(),'Vol fixture','LFQQ','LFPG',now()+interval '1 day',now()+interval '25 hours');
if jsonb_array_length(public.tracker_event_list(auth.uid())->'events')<>1 then raise exception 'Doublon'; end if;
end$$;
set app.test_uid='00000000-0000-0000-0000-000000000002';
do $$declare event uuid; row_data jsonb;begin
event:=(public.tracker_event_list(auth.uid())->'events'->0->>'id')::uuid;
begin
perform public.tracker_event_publish(auth.uid(),'Non autorisé','LFQQ','LFPG',now()+interval '2 days',now()+interval '49 hours');
raise exception 'Publication pilote permise';exception when insufficient_privilege then null;end;
begin
perform public.tracker_event_set('00000000-0000-0000-0000-000000000003',event,true);
raise exception 'Usurpation permise';exception when insufficient_privilege then null;end;
perform public.tracker_event_set(auth.uid(),event,true);
row_data:=public.tracker_event_set(auth.uid(),event,true)->'events'->0;
if row_data->>'count'<>'1' or row_data->>'joined'<>'true' then raise exception 'Double inscription';end if;
begin
perform * from public.tracker_collective_registrations;
raise exception 'Roster accessible'; exception when insufficient_privilege then null;end;
end$$;
set app.test_uid='00000000-0000-0000-0000-000000000003';
do $$declare event uuid; row_data jsonb;begin
row_data:=public.tracker_event_list(auth.uid())->'events'->0;
if row_data->>'count'<>'1' or row_data->>'joined'<>'false' then raise exception 'Identité croisée'; end if;
event:=(row_data->>'id')::uuid;
perform public.tracker_event_set(auth.uid(),event,false);
row_data:=public.tracker_event_set(auth.uid(),event,true)->'events'->0;
if row_data->>'count'<>'2' or row_data->>'joined'<>'true' then raise exception 'Second pilote absent';end if;
row_data:=public.tracker_event_set(auth.uid(),event,false)->'events'->0;
if row_data->>'count'<>'1' or row_data->>'joined'<>'false' then raise exception 'Désinscription incorrecte'; end if;
end$$;
set app.test_uid='00000000-0000-0000-0000-000000000004';
do $$begin
begin perform public.tracker_event_list(auth.uid());raise exception 'En attente autorisé';exception when insufficient_privilege then null;end;
end$$;
reset role;
set role anon;
do $$begin
begin perform public.tracker_event_list(null);raise exception 'Anon autorisé';exception when insufficient_privilege then null;end;
end$$;
reset role;
