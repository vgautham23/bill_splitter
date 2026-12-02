-- Run in Supabase SQL Editor after creating your owner account.
-- Replace the UUID below with your account's id from Authentication > Users.

create table if not exists public.scan_events (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now()
);

alter table public.scan_events enable row level security;

revoke all on table public.scan_events from anon, authenticated;
grant insert on table public.scan_events to anon, authenticated;
grant select on table public.scan_events to authenticated;

drop policy if exists "Anyone can record a successful scan" on public.scan_events;
create policy "Anyone can record a successful scan"
  on public.scan_events for insert
  to anon, authenticated
  with check (true);

drop policy if exists "Only the owner can read scan events" on public.scan_events;
create policy "Only the owner can read scan events"
  on public.scan_events for select
  to authenticated
  using ((select auth.uid()) = 'OWNER_AUTH_USER_UUID'::uuid);
