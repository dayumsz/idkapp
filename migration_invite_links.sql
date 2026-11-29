-- Invite links with an expiration the server manager picks (1 hour / 1 day / 1 week / permanent).
-- Run once in the Supabase SQL editor, after migration_servers.sql and migration_discord.sql.

alter table servers add column if not exists invite_expires_at timestamptz;
-- null = permanent (never expires)

-- regenerate_invite now takes how long the new code should last.
-- duration is one of: '1h', '1d', '1w', 'permanent' (anything else is treated as permanent).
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

-- join_server now rejects an invite whose time has passed.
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
