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
  using ((select auth.uid()) = '16e0a109-23dc-42dd-9011-9bbed52dde3e'::uuid);

-- Bill history stores only the reviewed item list and bill totals. It does not
-- store receipt images, participant names, or per-person assignments.
create table if not exists public.saved_bills (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  bill_date date not null default current_date,
  items jsonb not null check (jsonb_typeof(items) = 'array'),
  subtotal_cents integer not null check (subtotal_cents >= 0),
  tax_cents integer not null check (tax_cents >= 0),
  total_cents integer not null check (total_cents = subtotal_cents + tax_cents),
  tax_enabled boolean not null default true,
  created_at timestamptz not null default now()
);

create index if not exists saved_bills_owner_date_idx
  on public.saved_bills (owner_id, bill_date desc, created_at desc);

alter table public.saved_bills enable row level security;

revoke all on table public.saved_bills from anon, authenticated;
grant select, insert on table public.saved_bills to authenticated;

drop policy if exists "Only the owner can read saved bills" on public.saved_bills;
drop policy if exists "Users can read their own saved bills" on public.saved_bills;
create policy "Users can read their own saved bills"
  on public.saved_bills for select
  to authenticated
  using (owner_id = (select auth.uid()));

drop policy if exists "Only the owner can save bills" on public.saved_bills;
drop policy if exists "Users can save their own bills" on public.saved_bills;
create policy "Users can save their own bills"
  on public.saved_bills for insert
  to authenticated
  with check (owner_id = (select auth.uid()));

drop policy if exists "Only the owner can delete saved bills" on public.saved_bills;
drop policy if exists "Users can delete their own saved bills" on public.saved_bills;
