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
