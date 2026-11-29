create table profiles (
  id uuid primary key references auth.users on delete cascade,
  public_id text unique not null default upper(substr(md5(random()::text || clock_timestamp()::text), 1, 8)),
  display_name text not null default 'User',
  avatar_url text,
  banner_url text,
  bio text,
  created_at timestamptz not null default now()
);
create table conversations (
  id uuid primary key default gen_random_uuid(),
  name text,
  is_group boolean not null default false,
  owner_id uuid references profiles on delete set null,
  created_at timestamptz not null default now()
);
create table members (
  conversation_id uuid references conversations on delete cascade,
  user_id uuid references profiles on delete cascade,
  primary key (conversation_id, user_id)
);
create table messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references conversations on delete cascade,
  sender_id uuid not null references profiles,
  kind text not null default 'text',
  body text,
  image_url text,
  created_at timestamptz not null default now()
);
create index on messages (conversation_id, created_at);

create function handle_new_user() returns trigger language plpgsql security definer set search_path = public as $$
begin insert into profiles (id) values (new.id); return new; end $$;
create trigger on_auth_user_created after insert on auth.users for each row execute function handle_new_user();

create function is_member(cid uuid) returns boolean language sql security definer stable set search_path = public as $$
  select exists (select 1 from members where conversation_id = cid and user_id = auth.uid())
$$;

alter table profiles enable row level security;
alter table conversations enable row level security;
alter table members enable row level security;
alter table messages enable row level security;

create policy "profiles read" on profiles for select to authenticated using (true);
create policy "profiles update own" on profiles for update to authenticated using (id = auth.uid());
create policy "conversations read" on conversations for select to authenticated using (is_member(id));
create policy "members read" on members for select to authenticated using (is_member(conversation_id));
create policy "messages read" on messages for select to authenticated using (is_member(conversation_id));
create policy "messages insert" on messages for insert to authenticated with check (is_member(conversation_id) and sender_id = auth.uid());

insert into storage.buckets (id, name, public, allowed_mime_types, file_size_limit) values
  ('avatars', 'avatars', true, array['image/png', 'image/jpeg', 'image/gif'], 5242880),
  ('chat-images', 'chat-images', true, array['image/png', 'image/jpeg'], 10485760),
  ('banners', 'banners', true, array['image/png', 'image/jpeg', 'image/gif'], 8388608);
create policy "upload images" on storage.objects for insert to authenticated
  with check (bucket_id in ('avatars', 'chat-images', 'banners') and (storage.foldername(name))[1] = auth.uid()::text);

alter publication supabase_realtime add table messages, members;

create table friendships (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references profiles on delete cascade,
  addressee_id uuid not null references profiles on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted')),
  created_at timestamptz not null default now(),
  check (requester_id <> addressee_id)
);
create unique index friendships_pair on friendships (least(requester_id, addressee_id), greatest(requester_id, addressee_id));
alter table friendships enable row level security;
create policy "friendships read" on friendships for select to authenticated
  using (requester_id = auth.uid() or addressee_id = auth.uid());

create function are_friends(a uuid, b uuid) returns boolean language sql security definer stable set search_path = public as $$
  select exists (
    select 1 from friendships
    where status = 'accepted'
      and ((requester_id = a and addressee_id = b) or (requester_id = b and addressee_id = a))
  )
$$;

create function send_friend_request(target_public_id text) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); target uuid; f friendships;
begin
  select id into target from profiles where public_id = upper(trim(target_public_id));
  if target is null then raise exception 'ID not found'; end if;
  if target = me then raise exception 'You cannot add yourself'; end if;
  select * into f from friendships
  where (requester_id = me and addressee_id = target) or (requester_id = target and addressee_id = me);
  if found then
    if f.status = 'accepted' then raise exception 'Already friends'; end if;
    if f.requester_id = me then raise exception 'Request already sent'; end if;
    update friendships set status = 'accepted' where id = f.id;
    return;
  end if;
  insert into friendships (requester_id, addressee_id) values (me, target);
end $$;

create function accept_friend(other uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update friendships set status = 'accepted'
  where requester_id = other and addressee_id = auth.uid() and status = 'pending';
  if not found then raise exception 'Request not found'; end if;
end $$;

create function remove_friend(other uuid) returns void language sql security definer set search_path = public as $$
  delete from friendships
  where (requester_id = auth.uid() and addressee_id = other) or (requester_id = other and addressee_id = auth.uid())
$$;

create function open_dm(friend uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); cid uuid;
begin
  if not are_friends(me, friend) then raise exception 'You can only message friends'; end if;
  select c.id into cid from conversations c
  where not c.is_group
    and exists (select 1 from members where conversation_id = c.id and user_id = me)
    and exists (select 1 from members where conversation_id = c.id and user_id = friend)
  limit 1;
  if cid is null then
    insert into conversations (is_group) values (false) returning id into cid;
    insert into members (conversation_id, user_id) values (cid, me), (cid, friend);
  end if;
  return cid;
end $$;

create function create_group(group_name text, member_ids uuid[]) returns uuid
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); cid uuid; m uuid;
begin
  if group_name is null or btrim(group_name) = '' then raise exception 'Group name required'; end if;
  foreach m in array coalesce(member_ids, '{}') loop
    if not are_friends(me, m) then raise exception 'You can only add friends to a group'; end if;
  end loop;
  insert into conversations (name, is_group, owner_id) values (btrim(group_name), true, me) returning id into cid;
  insert into members (conversation_id, user_id)
  select distinct cid, x from unnest(array_append(coalesce(member_ids, '{}'), me)) as x;
  return cid;
end $$;

create function add_group_member(cid uuid, new_member uuid) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if not exists (select 1 from conversations where id = cid and is_group and owner_id = me) then
    raise exception 'Only the group owner can add members';
  end if;
  if not are_friends(me, new_member) then raise exception 'You can only add your friends'; end if;
  insert into members (conversation_id, user_id) values (cid, new_member) on conflict do nothing;
end $$;

create function leave_group(cid uuid) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); nxt uuid;
begin
  delete from members
  where conversation_id = cid and user_id = me
    and exists (select 1 from conversations where id = cid and is_group);
  select user_id into nxt from members where conversation_id = cid limit 1;
  if nxt is null then
    delete from conversations where id = cid and is_group;
  else
    update conversations set owner_id = nxt where id = cid and owner_id = me;
  end if;
end $$;

alter publication supabase_realtime add table friendships;

-- spoiler and view once (see migration_media.sql)
alter table messages add column if not exists spoiler boolean not null default false;
alter table messages add column if not exists view_once boolean not null default false;

-- View once photos live in a private bucket, the path is only readable through open_view_once()
insert into storage.buckets (id, name, public, allowed_mime_types, file_size_limit)
values ('chat-once', 'chat-once', false, array['image/png', 'image/jpeg'], 10485760)
on conflict (id) do nothing;

create policy "upload once media" on storage.objects for insert to authenticated
  with check (bucket_id = 'chat-once' and (storage.foldername(name))[1] = auth.uid()::text);

create table if not exists once_media (
  message_id uuid primary key references messages on delete cascade,
  path text not null
);
alter table once_media enable row level security; -- no policies, only the functions below touch it

create table if not exists message_views (
  message_id uuid not null references messages on delete cascade,
  user_id uuid not null references profiles on delete cascade,
  viewed_at timestamptz not null default now(),
  primary key (message_id, user_id)
);
alter table message_views enable row level security;
create policy "views read" on message_views for select to authenticated
  using (
    user_id = auth.uid()
    or exists (select 1 from messages m where m.id = message_id and m.sender_id = auth.uid())
  );

create or replace function can_read_once(p text) returns boolean
language sql security definer stable set search_path = public as $$
  select exists (
    select 1 from once_media o
    join message_views v on v.message_id = o.message_id
    where o.path = p and v.user_id = auth.uid() and v.viewed_at > now() - interval '2 minutes'
  )
$$;

-- a photo can only be read for a short window right after the recipient opened it
create policy "read once media" on storage.objects for select to authenticated
  using (bucket_id = 'chat-once' and can_read_once(name));

create or replace function send_view_once(cid uuid, path text, caption text) returns uuid
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); mid uuid;
begin
  if not is_member(cid) then raise exception 'Not a member of this conversation'; end if;
  if split_part(path, '/', 1) <> me::text then raise exception 'Invalid path'; end if;
  insert into messages (conversation_id, sender_id, body, view_once)
  values (cid, me, nullif(btrim(caption), ''), true) returning id into mid;
  insert into once_media (message_id, path) values (mid, path);
  return mid;
end $$;

create or replace function open_view_once(mid uuid) returns text
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); m messages; p text;
begin
  select * into m from messages where id = mid and view_once;
  if not found or not is_member(m.conversation_id) then raise exception 'Not found'; end if;
  if m.sender_id = me then raise exception 'You cannot open your own photo'; end if;
  insert into message_views (message_id, user_id) values (mid, me) on conflict do nothing;
  if not found then
    -- short grace period so a failed download can be retried
    if not exists (
      select 1 from message_views
      where message_id = mid and user_id = me and viewed_at > now() - interval '30 seconds'
    ) then
      raise exception 'Already opened';
    end if;
  end if;
  select path into p from once_media where message_id = mid;
  return p;
end $$;

alter publication supabase_realtime add table message_views;

-- group icons (see migration_group_icon.sql)
alter table conversations add column if not exists icon_url text;

create or replace function set_group_icon(cid uuid, url text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from conversations where id = cid and is_group and owner_id = auth.uid()) then
    raise exception 'Only the group owner can change the icon';
  end if;
  if nullif(btrim(url), '') is not null and url !~ '^https?://' then
    raise exception 'Invalid icon url';
  end if;
  update conversations set icon_url = nullif(btrim(url), '') where id = cid;
end $$;

do $$ begin
  alter publication supabase_realtime add table conversations;
exception when duplicate_object then null;
end $$;

-- servers, channels and webhooks (see migration_servers.sql)
-- a "channel" is just a conversations row tagged with server_id: it reuses every existing
-- messages/members/realtime/call mechanism, so nothing about DMs or groups changes.

create table if not exists servers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  icon_url text,
  owner_id uuid not null references profiles on delete cascade,
  invite_code text unique not null default upper(substr(md5(random()::text || clock_timestamp()::text), 1, 8)),
  created_at timestamptz not null default now()
);

create table if not exists server_members (
  server_id uuid references servers on delete cascade,
  user_id uuid references profiles on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (server_id, user_id)
);

create function is_server_member(sid uuid) returns boolean
language sql security definer stable set search_path = public as $$
  select exists (select 1 from server_members where server_id = sid and user_id = auth.uid())
$$;

alter table servers enable row level security;
alter table server_members enable row level security;
create policy "servers read" on servers for select to authenticated using (is_server_member(id));
create policy "server_members read" on server_members for select to authenticated using (is_server_member(server_id));

-- a channel is a conversation that belongs to a server; "position" orders the channel list
alter table conversations add column if not exists server_id uuid references servers on delete cascade;
alter table conversations add column if not exists position int not null default 0;
create index if not exists conversations_server_idx on conversations (server_id, position);

create function is_server_owner(sid uuid) returns boolean
language sql security definer stable set search_path = public as $$
  select exists (select 1 from servers where id = sid and owner_id = auth.uid())
$$;

create table if not exists webhooks (
  id uuid primary key default gen_random_uuid(),
  channel_id uuid not null references conversations on delete cascade,
  name text not null default 'Webhook',
  avatar_url text,
  token text not null unique default encode(gen_random_bytes(24), 'hex'),
  created_by uuid not null references profiles,
  created_at timestamptz not null default now()
);
alter table webhooks enable row level security;

-- only the server owner can see or manage webhooks (the token is a bearer secret, like Discord's)
create policy "webhooks read" on webhooks for select to authenticated
  using (exists (select 1 from conversations c where c.id = channel_id and is_server_owner(c.server_id)));
create policy "webhooks insert" on webhooks for insert to authenticated
  with check (
    created_by = auth.uid()
    and exists (select 1 from conversations c where c.id = channel_id and is_server_owner(c.server_id))
  );
create policy "webhooks update" on webhooks for update to authenticated
  using (exists (select 1 from conversations c where c.id = channel_id and is_server_owner(c.server_id)));
create policy "webhooks delete" on webhooks for delete to authenticated
  using (exists (select 1 from conversations c where c.id = channel_id and is_server_owner(c.server_id)));

-- a webhook post has no Supabase session (it comes from the /api/webhooks route with the service role key),
-- so the display name/avatar are snapshotted on the message itself instead of relying on a live join
alter table messages add column if not exists webhook_id uuid references webhooks on delete set null;
alter table messages add column if not exists webhook_name text;
alter table messages add column if not exists webhook_avatar_url text;

create function create_channel(sid uuid, channel_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); cid uuid; nextpos int; slug text;
begin
  if not is_server_owner(sid) then raise exception 'Only the server owner can create channels'; end if;
  slug := lower(regexp_replace(btrim(channel_name), '\s+', '-', 'g'));
  if slug = '' then raise exception 'Channel name required'; end if;
  select coalesce(max(position), -1) + 1 into nextpos from conversations where server_id = sid;
  insert into conversations (name, is_group, owner_id, server_id, position)
  values (slug, true, me, sid, nextpos)
  returning id into cid;
  insert into members (conversation_id, user_id)
  select cid, user_id from server_members where server_id = sid;
  return cid;
end $$;

create function create_server(server_name text, icon_url text) returns uuid
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); sid uuid;
begin
  if server_name is null or btrim(server_name) = '' then raise exception 'Server name required'; end if;
  if nullif(btrim(icon_url), '') is not null and icon_url !~ '^https?://' then raise exception 'Invalid icon url'; end if;
  insert into servers (name, owner_id, icon_url) values (btrim(server_name), me, nullif(btrim(icon_url), '')) returning id into sid;
  insert into server_members (server_id, user_id) values (sid, me);
  perform create_channel(sid, 'general');
  return sid;
end $$;

create function join_server(invite text) returns uuid
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); sid uuid;
begin
  select id into sid from servers where invite_code = upper(trim(invite));
  if sid is null then raise exception 'Invite not found'; end if;
  insert into server_members (server_id, user_id) values (sid, me) on conflict do nothing;
  insert into members (conversation_id, user_id)
  select c.id, me from conversations c where c.server_id = sid
  on conflict do nothing;
  return sid;
end $$;

create function leave_server(sid uuid) returns void
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); nxt uuid;
begin
  if exists (select 1 from servers where id = sid and owner_id = me) then
    select user_id into nxt from server_members where server_id = sid and user_id <> me limit 1;
    if nxt is null then
      delete from servers where id = sid; -- cascades its channels, members and webhooks
      return;
    end if;
    update servers set owner_id = nxt where id = sid;
  end if;
  delete from server_members where server_id = sid and user_id = me;
  delete from members where user_id = me and conversation_id in (select id from conversations where server_id = sid);
end $$;

create function rename_channel(cid uuid, new_name text) returns void
language plpgsql security definer set search_path = public as $$
declare sid uuid; slug text;
begin
  select server_id into sid from conversations where id = cid;
  if sid is null then raise exception 'Channel not found'; end if;
  if not is_server_owner(sid) then raise exception 'Only the server owner can rename channels'; end if;
  slug := lower(regexp_replace(btrim(new_name), '\s+', '-', 'g'));
  if slug = '' then raise exception 'Channel name required'; end if;
  update conversations set name = slug where id = cid;
end $$;

create function delete_channel(cid uuid) returns void
language plpgsql security definer set search_path = public as $$
declare sid uuid; cnt int;
begin
  select server_id into sid from conversations where id = cid;
  if sid is null then raise exception 'Channel not found'; end if;
  if not is_server_owner(sid) then raise exception 'Only the server owner can delete channels'; end if;
  select count(*) into cnt from conversations where server_id = sid;
  if cnt <= 1 then raise exception 'A server needs at least one channel'; end if;
  delete from conversations where id = cid;
end $$;

create function set_server_icon(sid uuid, url text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_server_owner(sid) then raise exception 'Only the server owner can change the icon'; end if;
  if nullif(btrim(url), '') is not null and url !~ '^https?://' then raise exception 'Invalid icon url'; end if;
  update servers set icon_url = nullif(btrim(url), '') where id = sid;
end $$;

create function rename_server(sid uuid, new_name text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_server_owner(sid) then raise exception 'Only the server owner can rename the server'; end if;
  if new_name is null or btrim(new_name) = '' then raise exception 'Server name required'; end if;
  update servers set name = btrim(new_name) where id = sid;
end $$;

create function regenerate_invite(sid uuid) returns text
language plpgsql security definer set search_path = public as $$
declare code text;
begin
  if not is_server_owner(sid) then raise exception 'Only the server owner can regenerate the invite'; end if;
  code := upper(substr(md5(random()::text || clock_timestamp()::text), 1, 8));
  update servers set invite_code = code where id = sid;
  return code;
end $$;

-- so channel renames / icon changes / new servers show up live without a reload
do $$ begin
  alter publication supabase_realtime add table servers;
exception when duplicate_object then null;
end $$;
do $$ begin
  alter publication supabase_realtime add table server_members;
exception when duplicate_object then null;
end $$;

-- ===================================================================
-- Discord rebuild: categories, voice channels, roles & permissions
-- (see migration_discord.sql for the standalone version with comments)
-- ===================================================================

-- Discord-style rebuild: categories, voice channels, roles & permissions, member kicking,
-- server deletion, and permission-gated webhooks. Run this AFTER migration_servers.sql
-- (or after the "servers, channels and webhooks" block in supabase.sql).
--
-- Everything that used to require "you are the server owner" now goes through has_permission(),
-- a small Discord-style permission bitmask. The owner always passes every check; everyone else
-- passes only if one of their roles (or the @everyone role, which every member has implicitly)
-- grants that specific bit or the ADMINISTRATOR bit.
--
--   1  ADMINISTRATOR   - bypasses every other check
--   2  MANAGE_SERVER   - rename the server, change its icon, regenerate the invite, delete it
--   4  MANAGE_ROLES    - create/edit/delete roles, assign/remove them from members
--   8  MANAGE_CHANNELS - create/rename/delete channels and categories, move a channel between them
--   16 KICK_MEMBERS    - remove a member from the server
--   32 MANAGE_WEBHOOKS - create/delete webhooks
--   64 MANAGE_MESSAGES - reserved for moderation (see notes at the bottom)

-- ---------- categories ----------
create table if not exists categories (
  id uuid primary key default gen_random_uuid(),
  server_id uuid not null references servers on delete cascade,
  name text not null,
  position int not null default 0,
  created_at timestamptz not null default now()
);
alter table categories enable row level security;
drop policy if exists "categories read" on categories;
create policy "categories read" on categories for select to authenticated using (is_server_member(server_id));

-- ---------- channels: type + category ----------
alter table conversations add column if not exists channel_type text not null default 'text';
alter table conversations drop constraint if exists conversations_channel_type_check;
alter table conversations add constraint conversations_channel_type_check check (channel_type in ('text', 'voice'));
alter table conversations add column if not exists category_id uuid references categories on delete set null;
create index if not exists conversations_category_idx on conversations (category_id, position);

-- ---------- roles ----------
create table if not exists roles (
  id uuid primary key default gen_random_uuid(),
  server_id uuid not null references servers on delete cascade,
  name text not null,
  color text not null default '#99aab5',
  position int not null default 0,
  permissions bigint not null default 0,
  is_default boolean not null default false,
  created_at timestamptz not null default now()
);
alter table roles enable row level security;
drop policy if exists "roles read" on roles;
create policy "roles read" on roles for select to authenticated using (is_server_member(server_id));

create table if not exists member_roles (
  server_id uuid not null references servers on delete cascade,
  user_id uuid not null references profiles on delete cascade,
  role_id uuid not null references roles on delete cascade,
  primary key (server_id, user_id, role_id)
);
alter table member_roles enable row level security;
drop policy if exists "member_roles read" on member_roles;
create policy "member_roles read" on member_roles for select to authenticated using (is_server_member(server_id));

-- every existing server gets its @everyone role (new servers get one from create_server below)
insert into roles (server_id, name, color, position, permissions, is_default)
select s.id, '@everyone', '#99aab5', 0, 0, true
from servers s
where not exists (select 1 from roles r where r.server_id = s.id and r.is_default);

create or replace function has_permission(sid uuid, perm bigint) returns boolean
language sql security definer stable set search_path = public as $$
  select
    exists (select 1 from servers where id = sid and owner_id = auth.uid())
    or exists (
      select 1 from member_roles mr join roles r on r.id = mr.role_id
      where mr.server_id = sid and mr.user_id = auth.uid()
        and (r.permissions & 1 <> 0 or r.permissions & perm <> 0)
    )
    or exists (
      select 1 from roles r where r.server_id = sid and r.is_default
        and (r.permissions & 1 <> 0 or r.permissions & perm <> 0)
    )
$$;

-- ---------- channels & categories now go through has_permission ----------
drop function if exists create_channel(uuid, text);
create function create_channel(sid uuid, channel_name text, ctype text default 'text', cat_id uuid default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); cid uuid; nextpos int; slug text;
begin
  if not has_permission(sid, 8) then raise exception 'You do not have permission to manage channels'; end if;
  if ctype not in ('text', 'voice') then raise exception 'Invalid channel type'; end if;
  if cat_id is not null and not exists (select 1 from categories where id = cat_id and server_id = sid) then
    raise exception 'Category not found';
  end if;
  slug := lower(regexp_replace(btrim(channel_name), '\s+', '-', 'g'));
  if slug = '' then raise exception 'Channel name required'; end if;
  select coalesce(max(position), -1) + 1 into nextpos from conversations where server_id = sid and category_id is not distinct from cat_id;
  insert into conversations (name, is_group, owner_id, server_id, position, channel_type, category_id)
  values (slug, true, me, sid, nextpos, ctype, cat_id)
  returning id into cid;
  insert into members (conversation_id, user_id)
  select cid, user_id from server_members where server_id = sid;
  return cid;
end $$;

create or replace function rename_channel(cid uuid, new_name text) returns void
language plpgsql security definer set search_path = public as $$
declare sid uuid; slug text;
begin
  select server_id into sid from conversations where id = cid;
  if sid is null then raise exception 'Channel not found'; end if;
  if not has_permission(sid, 8) then raise exception 'You do not have permission to manage channels'; end if;
  slug := lower(regexp_replace(btrim(new_name), '\s+', '-', 'g'));
  if slug = '' then raise exception 'Channel name required'; end if;
  update conversations set name = slug where id = cid;
end $$;

create or replace function delete_channel(cid uuid) returns void
language plpgsql security definer set search_path = public as $$
declare sid uuid; cnt int;
begin
  select server_id into sid from conversations where id = cid;
  if sid is null then raise exception 'Channel not found'; end if;
  if not has_permission(sid, 8) then raise exception 'You do not have permission to manage channels'; end if;
  select count(*) into cnt from conversations where server_id = sid;
  if cnt <= 1 then raise exception 'A server needs at least one channel'; end if;
  delete from conversations where id = cid;
end $$;

create function set_channel_category(cid uuid, cat_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare sid uuid; nextpos int;
begin
  select server_id into sid from conversations where id = cid;
  if sid is null then raise exception 'Channel not found'; end if;
  if not has_permission(sid, 8) then raise exception 'You do not have permission to manage channels'; end if;
  if cat_id is not null and not exists (select 1 from categories where id = cat_id and server_id = sid) then
    raise exception 'Category not found';
  end if;
  select coalesce(max(position), -1) + 1 into nextpos from conversations where server_id = sid and category_id is not distinct from cat_id;
  update conversations set category_id = cat_id, position = nextpos where id = cid;
end $$;

create function create_category(sid uuid, cat_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare cid uuid; nextpos int;
begin
  if not has_permission(sid, 8) then raise exception 'You do not have permission to manage channels'; end if;
  if cat_name is null or btrim(cat_name) = '' then raise exception 'Category name required'; end if;
  select coalesce(max(position), -1) + 1 into nextpos from categories where server_id = sid;
  insert into categories (server_id, name, position) values (sid, btrim(cat_name), nextpos) returning id into cid;
  return cid;
end $$;

create function rename_category(cat_id uuid, new_name text) returns void
language plpgsql security definer set search_path = public as $$
declare sid uuid;
begin
  select server_id into sid from categories where id = cat_id;
  if sid is null then raise exception 'Category not found'; end if;
  if not has_permission(sid, 8) then raise exception 'You do not have permission to manage channels'; end if;
  if new_name is null or btrim(new_name) = '' then raise exception 'Category name required'; end if;
  update categories set name = btrim(new_name) where id = cat_id;
end $$;

create function delete_category(cat_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare sid uuid;
begin
  select server_id into sid from categories where id = cat_id;
  if sid is null then raise exception 'Category not found'; end if;
  if not has_permission(sid, 8) then raise exception 'You do not have permission to manage channels'; end if;
  update conversations set category_id = null where category_id = cat_id;
  delete from categories where id = cat_id;
end $$;

-- ---------- server-level actions now go through has_permission ----------
create or replace function set_server_icon(sid uuid, url text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not has_permission(sid, 2) then raise exception 'You do not have permission to manage this server'; end if;
  if nullif(btrim(url), '') is not null and url !~ '^https?://' then raise exception 'Invalid icon url'; end if;
  update servers set icon_url = nullif(btrim(url), '') where id = sid;
end $$;

create or replace function rename_server(sid uuid, new_name text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not has_permission(sid, 2) then raise exception 'You do not have permission to manage this server'; end if;
  if new_name is null or btrim(new_name) = '' then raise exception 'Server name required'; end if;
  update servers set name = btrim(new_name) where id = sid;
end $$;

create or replace function regenerate_invite(sid uuid) returns text
language plpgsql security definer set search_path = public as $$
declare code text;
begin
  if not has_permission(sid, 2) then raise exception 'You do not have permission to manage this server'; end if;
  code := upper(substr(md5(random()::text || clock_timestamp()::text), 1, 8));
  update servers set invite_code = code where id = sid;
  return code;
end $$;

create function delete_server(sid uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from servers where id = sid and owner_id = auth.uid()) then
    raise exception 'Only the server owner can delete the server';
  end if;
  delete from servers where id = sid; -- cascades channels, members, roles and webhooks
end $$;

create function kick_member(sid uuid, target_user uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not has_permission(sid, 16) then raise exception 'You do not have permission to kick members'; end if;
  if exists (select 1 from servers where id = sid and owner_id = target_user) then
    raise exception 'You cannot kick the server owner';
  end if;
  delete from server_members where server_id = sid and user_id = target_user;
  delete from member_roles where server_id = sid and user_id = target_user;
  delete from members where user_id = target_user and conversation_id in (select id from conversations where server_id = sid);
end $$;

-- server creation now also sets up the @everyone role
create or replace function create_server(server_name text, icon_url text) returns uuid
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); sid uuid;
begin
  if server_name is null or btrim(server_name) = '' then raise exception 'Server name required'; end if;
  if nullif(btrim(icon_url), '') is not null and icon_url !~ '^https?://' then raise exception 'Invalid icon url'; end if;
  insert into servers (name, owner_id, icon_url) values (btrim(server_name), me, nullif(btrim(icon_url), '')) returning id into sid;
  insert into server_members (server_id, user_id) values (sid, me);
  insert into roles (server_id, name, color, position, permissions, is_default) values (sid, '@everyone', '#99aab5', 0, 0, true);
  perform create_channel(sid, 'general', 'text', null);
  return sid;
end $$;

-- ---------- role CRUD ----------
create function create_role(sid uuid, role_name text, color text default '#99aab5') returns uuid
language plpgsql security definer set search_path = public as $$
declare rid uuid; nextpos int;
begin
  if not has_permission(sid, 4) then raise exception 'You do not have permission to manage roles'; end if;
  if role_name is null or btrim(role_name) = '' then raise exception 'Role name required'; end if;
  select coalesce(max(position), 0) + 1 into nextpos from roles where server_id = sid;
  insert into roles (server_id, name, color, position)
  values (sid, btrim(role_name), coalesce(nullif(btrim(color), ''), '#99aab5'), nextpos)
  returning id into rid;
  return rid;
end $$;

create function update_role(rid uuid, new_name text, new_color text, new_permissions bigint) returns void
language plpgsql security definer set search_path = public as $$
declare sid uuid; is_def boolean;
begin
  select server_id, is_default into sid, is_def from roles where id = rid;
  if sid is null then raise exception 'Role not found'; end if;
  if not has_permission(sid, 4) then raise exception 'You do not have permission to manage roles'; end if;
  update roles set
    name = case when is_def then name else coalesce(nullif(btrim(new_name), ''), name) end,
    color = coalesce(nullif(btrim(new_color), ''), color),
    permissions = coalesce(new_permissions, permissions)
  where id = rid;
end $$;

create function delete_role(rid uuid) returns void
language plpgsql security definer set search_path = public as $$
declare sid uuid; is_def boolean;
begin
  select server_id, is_default into sid, is_def from roles where id = rid;
  if sid is null then raise exception 'Role not found'; end if;
  if is_def then raise exception 'The @everyone role cannot be deleted'; end if;
  if not has_permission(sid, 4) then raise exception 'You do not have permission to manage roles'; end if;
  delete from roles where id = rid;
end $$;

create function reorder_role(rid uuid, new_position int) returns void
language plpgsql security definer set search_path = public as $$
declare sid uuid;
begin
  select server_id into sid from roles where id = rid;
  if sid is null then raise exception 'Role not found'; end if;
  if not has_permission(sid, 4) then raise exception 'You do not have permission to manage roles'; end if;
  update roles set position = new_position where id = rid;
end $$;

create function assign_role(sid uuid, target_user uuid, rid uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not has_permission(sid, 4) then raise exception 'You do not have permission to manage roles'; end if;
  if not exists (select 1 from roles where id = rid and server_id = sid and not is_default) then
    raise exception 'Role not found';
  end if;
  if not exists (select 1 from server_members where server_id = sid and user_id = target_user) then
    raise exception 'Not a member of this server';
  end if;
  insert into member_roles (server_id, user_id, role_id) values (sid, target_user, rid) on conflict do nothing;
end $$;

create function unassign_role(sid uuid, target_user uuid, rid uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not has_permission(sid, 4) then raise exception 'You do not have permission to manage roles'; end if;
  delete from member_roles where server_id = sid and user_id = target_user and role_id = rid;
end $$;

-- ---------- webhooks: owner-only -> permission-gated ----------
drop policy if exists "webhooks read" on webhooks;
drop policy if exists "webhooks insert" on webhooks;
drop policy if exists "webhooks update" on webhooks;
drop policy if exists "webhooks delete" on webhooks;
create policy "webhooks read" on webhooks for select to authenticated
  using (exists (select 1 from conversations c where c.id = channel_id and has_permission(c.server_id, 32)));
create policy "webhooks insert" on webhooks for insert to authenticated
  with check (
    created_by = auth.uid()
    and exists (select 1 from conversations c where c.id = channel_id and has_permission(c.server_id, 32))
  );
create policy "webhooks update" on webhooks for update to authenticated
  using (exists (select 1 from conversations c where c.id = channel_id and has_permission(c.server_id, 32)));
create policy "webhooks delete" on webhooks for delete to authenticated
  using (exists (select 1 from conversations c where c.id = channel_id and has_permission(c.server_id, 32)));

-- realtime: categories, roles and member_roles should update live, same as servers already do
do $$ begin alter publication supabase_realtime add table categories; exception when duplicate_object then null; end $$;
do $$ begin alter publication supabase_realtime add table roles; exception when duplicate_object then null; end $$;
do $$ begin alter publication supabase_realtime add table member_roles; exception when duplicate_object then null; end $$;

-- Note on MANAGE_MESSAGES (64): the message table already lets anyone delete their own message
-- ("Delete for everyone" in the chat menu). Letting a role with MANAGE_MESSAGES delete other
-- people's messages would need its own policy/RPC; the bit is reserved here so it can be wired up
-- later without renumbering every other permission.

-- ============================================================
-- Invite links with an expiration the server manager picks
-- (1 hour / 1 day / 1 week / permanent). See migration_invite_links.sql.
-- ============================================================

alter table servers add column if not exists invite_expires_at timestamptz;
-- null = permanent (never expires)

create or replace function regenerate_invite(sid uuid, duration text default 'permanent') returns text
language plpgsql security definer set search_path = public as $$
declare code text; exp timestamptz;
begin
  if not has_permission(sid, 2) then raise exception 'You do not have permission to manage this server'; end if;
  code := upper(substr(md5(random()::text || clock_timestamp()::text), 1, 8));
  exp := case duration
    when '1h' then now() + interval '1 hour'
    when '1d' then now() + interval '1 day'
    when '1w' then now() + interval '1 week'
    else null
  end;
  update servers set invite_code = code, invite_expires_at = exp where id = sid;
  return code;
end $$;

create or replace function join_server(invite text) returns uuid
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); sid uuid; exp timestamptz;
begin
  select id, invite_expires_at into sid, exp from servers where invite_code = upper(trim(invite));
  if sid is null then raise exception 'Invite not found'; end if;
  if exp is not null and exp <= now() then raise exception 'This invite has expired'; end if;
  insert into server_members (server_id, user_id) values (sid, me) on conflict do nothing;
  insert into members (conversation_id, user_id)
  select c.id, me from conversations c where c.server_id = sid
  on conflict do nothing;
  return sid;
end $$;
