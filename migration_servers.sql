-- Servers, channels and webhooks (Discord-style).
-- Run once in the Supabase SQL editor.
-- A "channel" is just a conversations row tagged with server_id: it reuses every existing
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
