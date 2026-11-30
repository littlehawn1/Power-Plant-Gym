-- QA-013: gym-wide announcements shown in every client's app (Home, below today's workout).
-- Coaches create, edit and delete them; every signed-in member can read the ones that haven't expired.
-- Safe to run more than once. Also included in setup.sql.
create table if not exists public.announcements (
  id          uuid primary key default gen_random_uuid(),
  title       text not null check (char_length(title) between 1 and 120),
  body        text not null default '' check (char_length(body) <= 2000),
  link        text check (link is null or link ~* '^https?://'),
  expires_on  date,                                   -- last day it shows; null = until removed
  created_by  uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
alter table public.announcements enable row level security;

drop policy if exists "members read current announcements" on public.announcements;
create policy "members read current announcements" on public.announcements for select to authenticated
  using (public.is_coach() or expires_on is null or expires_on >= (now() at time zone 'America/Los_Angeles')::date);
drop policy if exists "coaches add announcements" on public.announcements;
create policy "coaches add announcements" on public.announcements for insert to authenticated with check (public.is_coach());
drop policy if exists "coaches edit announcements" on public.announcements;
create policy "coaches edit announcements" on public.announcements for update to authenticated using (public.is_coach()) with check (public.is_coach());
drop policy if exists "coaches remove announcements" on public.announcements;
create policy "coaches remove announcements" on public.announcements for delete to authenticated using (public.is_coach());
grant select, insert, update, delete on public.announcements to authenticated;
