-- Fixes "my profile does nothing when I click it".
-- That happens when a signed-in user has no row in `profiles` yet: the
-- on_auth_user_created trigger only runs for NEW sign-ups made after
-- supabase.sql was applied, so any account created before that (or any
-- account whose row got deleted) is left with no profile, and the app
-- has nothing to show.
-- Run this once in the Supabase SQL editor. Safe to run again.

-- 1) Backfill a profile row for every auth user that is missing one.
insert into profiles (id)
select u.id from auth.users u
left join profiles p on p.id = u.id
where p.id is null;

-- 2) Let a signed-in user create their own profile row client-side too,
--    so the app can self-heal (see loadMe in components/Main.js) instead
--    of silently staying stuck with no profile forever.
drop policy if exists "profiles insert own" on profiles;
create policy "profiles insert own" on profiles
  for insert to authenticated
  with check (id = auth.uid());

-- 3) Profile color (the "Tema e faixa" / banner color picker from Discord):
--    shown behind the avatar when there is no banner image, and editable
--    from the "Edit profile" modal.
alter table profiles add column if not exists accent_color text;

-- 4) Card color: the color of the profile card itself (not just the banner
--    strip), also editable from "Edit profile".
alter table profiles add column if not exists card_color text;

-- 5) Both "profile color" (banner) and "card color" are now two-stop
--    gradients (pick a 2nd color and the two blend together): banner blends
--    left -> right, card blends top -> bottom.
alter table profiles add column if not exists accent_color2 text;
alter table profiles add column if not exists card_color2 text;
