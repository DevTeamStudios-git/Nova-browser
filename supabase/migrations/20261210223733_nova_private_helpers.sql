-- Move policy helpers out of the exposed API schema (security advisor 0029)
-- and stop exposing trigger functions to signed-in users.
create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

alter function public.is_live_member(uuid) set schema private;
alter function public.is_live_topic_member(text) set schema private;
alter function public._live_color(int) set schema private;

create or replace function private.is_live_topic_member(t text) returns boolean
language sql stable security definer set search_path = '' as $$
  select t ~ '^live:[0-9a-f-]{36}$' and private.is_live_member(substr(t, 6)::uuid);
$$;

create or replace function public.create_live_session(p_name text)
returns public.live_sessions
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  new_code text;
  s public.live_sessions;
  pname text;
begin
  if uid is null then raise exception 'Sign in to start a Live session'; end if;
  loop
    new_code := '';
    for i in 1..6 loop
      new_code := new_code || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1);
    end loop;
    exit when not exists (select 1 from public.live_sessions where code = new_code);
  end loop;
  insert into public.live_sessions (code, name, host_id)
  values (new_code, left(coalesce(nullif(btrim(p_name), ''), 'Live session'), 60), uid)
  returning * into s;
  select coalesce(display_name, '') into pname from public.profiles where id = uid;
  insert into public.live_members (session_id, user_id, role, color, display_name)
  values (s.id, uid, 'host', private._live_color(0), coalesce(pname, ''));
  return s;
end $$;

create or replace function public.join_live_session(p_code text)
returns public.live_sessions
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  s public.live_sessions;
  n int;
  pname text;
begin
  if uid is null then raise exception 'Sign in to join a Live session'; end if;
  select * into s from public.live_sessions
   where code = upper(btrim(p_code)) and ended_at is null
     and created_at > now() - interval '24 hours';
  if not found then raise exception 'No active session with that code'; end if;
  select count(*) into n from public.live_members where session_id = s.id;
  if n >= 12 then raise exception 'This session is full'; end if;
  select coalesce(display_name, '') into pname from public.profiles where id = uid;
  insert into public.live_members (session_id, user_id, role, color, display_name)
  values (s.id, uid, 'guest', private._live_color(n), coalesce(pname, ''))
  on conflict (session_id, user_id) do nothing;
  return s;
end $$;

revoke execute on function public.handle_new_user(), public.touch_updated_at() from authenticated;
revoke execute on function public.create_live_session(text), public.join_live_session(text) from public, anon;
grant execute on function public.create_live_session(text), public.join_live_session(text) to authenticated;
