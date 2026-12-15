-- Nova Browser cloud schema: profiles (sync) + Live sessions (members, chat).
-- Every table has RLS. Sessions and memberships are only created through the
-- security-definer RPCs below, so a code can't be used to list other sessions.

-- ── Profiles ────────────────────────────────────────────────────────────────
create table public.profiles (
  id           uuid primary key references auth.users (id) on delete cascade,
  display_name text check (char_length(display_name) <= 60),
  avatar       text check (char_length(avatar) <= 16),
  accent_color text check (accent_color ~ '^#[0-9a-fA-F]{6}$'),
  bookmarks    jsonb not null default '[]'::jsonb,
  settings     jsonb not null default '{}'::jsonb,
  last_seen    timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
alter table public.profiles enable row level security;

create policy profiles_select_own on public.profiles
  for select to authenticated using ((select auth.uid()) = id);
create policy profiles_insert_own on public.profiles
  for insert to authenticated with check ((select auth.uid()) = id);
create policy profiles_update_own on public.profiles
  for update to authenticated using ((select auth.uid()) = id) with check ((select auth.uid()) = id);

create function public.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;

create trigger profiles_touch before update on public.profiles
  for each row execute function public.touch_updated_at();

create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, left(coalesce(new.raw_user_meta_data ->> 'full_name',
                                new.raw_user_meta_data ->> 'name',
                                split_part(new.email, '@', 1)), 60))
  on conflict (id) do nothing;
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ── Live sessions ───────────────────────────────────────────────────────────
create table public.live_sessions (
  id         uuid primary key default gen_random_uuid(),
  code       text not null unique check (code ~ '^[A-HJ-NP-Z2-9]{6}$'),
  name       text not null check (char_length(name) between 1 and 60),
  host_id    uuid not null references auth.users (id) on delete cascade,
  mode       text not null default 'follow' check (mode in ('follow', 'free')),
  state      jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  ended_at   timestamptz
);

create table public.live_members (
  session_id   uuid not null references public.live_sessions (id) on delete cascade,
  user_id      uuid not null references auth.users (id) on delete cascade,
  role         text not null default 'guest' check (role in ('host', 'guest')),
  color        text not null check (color ~ '^#[0-9a-fA-F]{6}$'),
  display_name text not null default '' check (char_length(display_name) <= 60),
  joined_at    timestamptz not null default now(),
  primary key (session_id, user_id)
);
create index live_members_user_idx on public.live_members (user_id);

create table public.live_messages (
  id         bigint generated always as identity primary key,
  session_id uuid not null references public.live_sessions (id) on delete cascade,
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  body       text not null check (char_length(body) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index live_messages_session_idx on public.live_messages (session_id, created_at);
create index live_messages_user_idx on public.live_messages (user_id);
create index live_sessions_host_idx on public.live_sessions (host_id);

alter table public.live_sessions enable row level security;
alter table public.live_members  enable row level security;
alter table public.live_messages enable row level security;

-- Membership check used by policies (security definer avoids RLS recursion).
create function public.is_live_member(sid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.live_members m
                 where m.session_id = sid and m.user_id = (select auth.uid()));
$$;

create policy live_sessions_select on public.live_sessions
  for select to authenticated using (public.is_live_member(id));
create policy live_sessions_update_host on public.live_sessions
  for update to authenticated
  using ((select auth.uid()) = host_id) with check ((select auth.uid()) = host_id);

create policy live_members_select on public.live_members
  for select to authenticated using (public.is_live_member(session_id));
create policy live_members_leave on public.live_members
  for delete to authenticated using ((select auth.uid()) = user_id);

create policy live_messages_select on public.live_messages
  for select to authenticated using (public.is_live_member(session_id));
create policy live_messages_insert on public.live_messages
  for insert to authenticated with check (
    (select auth.uid()) = user_id
    and public.is_live_member(session_id)
    and exists (select 1 from public.live_sessions s where s.id = session_id and s.ended_at is null)
  );

-- Column-level grants: hosts may change name/mode/state/ended_at only.
revoke all on public.live_sessions, public.live_members, public.live_messages from anon;
revoke insert, update, delete on public.live_sessions from authenticated;
grant select on public.live_sessions to authenticated;
grant update (name, mode, state, ended_at) on public.live_sessions to authenticated;
revoke insert, update on public.live_members from authenticated;
grant select, delete on public.live_members to authenticated;
revoke update, delete on public.live_messages from authenticated;
grant select, insert on public.live_messages to authenticated;
revoke all on public.profiles from anon;

-- ── RPCs ────────────────────────────────────────────────────────────────────
create function public._live_color(n int) returns text
language sql immutable set search_path = '' as $$
  select (array['#1a73e8','#188038','#d93025','#e37400','#9334e6','#007b83','#c5221f','#3949ab'])[1 + (n % 8)];
$$;

create function public.create_live_session(p_name text)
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
  values (s.id, uid, 'host', public._live_color(0), coalesce(pname, ''));
  return s;
end $$;

create function public.join_live_session(p_code text)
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
  values (s.id, uid, 'guest', public._live_color(n), coalesce(pname, ''))
  on conflict (session_id, user_id) do nothing;
  return s;
end $$;

revoke execute on function public.create_live_session(text), public.join_live_session(text),
  public.is_live_member(uuid), public._live_color(int), public.handle_new_user(),
  public.touch_updated_at() from public, anon;
grant execute on function public.create_live_session(text), public.join_live_session(text),
  public.is_live_member(uuid) to authenticated;

-- ── Realtime: private channel "live:<session uuid>" limited to members ─────
create function public.is_live_topic_member(t text) returns boolean
language sql stable security definer set search_path = '' as $$
  select t ~ '^live:[0-9a-f-]{36}$' and public.is_live_member(substr(t, 6)::uuid);
$$;
revoke execute on function public.is_live_topic_member(text) from public, anon;
grant execute on function public.is_live_topic_member(text) to authenticated;

create policy live_realtime_read on realtime.messages
  for select to authenticated
  using (extension in ('broadcast', 'presence') and public.is_live_topic_member((select realtime.topic())));
create policy live_realtime_write on realtime.messages
  for insert to authenticated
  with check (extension in ('broadcast', 'presence') and public.is_live_topic_member((select realtime.topic())));

alter publication supabase_realtime add table public.live_messages, public.live_sessions;
