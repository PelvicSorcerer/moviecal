-- MOV-762: remember each person's home ZIP code, and what plays in each area.
--
-- This only adds. No existing table, row or function changes.
--
-- Rules the database holds, whoever calls it:
--
-- * An account has one home ZIP or none, and it is deleted with the account.
-- * Only that person can read or change it. The server can read it, to know which
--   areas to check, and can't change it.
-- * What plays in an area, and which theaters a region has, name no person. Only
--   the server can read or change them.
-- * Each area and each region is one row, replaced as a whole, so that a reader
--   never sees half of a check.

-- ---------------------------------------------------------------------------
-- 1. Home ZIP codes.
-- ---------------------------------------------------------------------------

create table public.home_zips (
  user_id uuid primary key references auth.users (id) on delete cascade,
  zip text not null
    constraint home_zips_zip_check check (zip ~ '^[0-9]{5}$')
);

comment on table public.home_zips is
  'The home ZIP code a person saved. No row means none. Never readable by anyone else, including people on the same list or in the same circle. Never log one.';

alter table public.home_zips enable row level security;

create policy "users can view their own home zip"
  on public.home_zips
  for select
  to authenticated
  using (user_id = (select auth.uid()));

create policy "users can save their own home zip"
  on public.home_zips
  for insert
  to authenticated
  with check (user_id = (select auth.uid()));

create policy "users can change their own home zip"
  on public.home_zips
  for update
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "users can remove their own home zip"
  on public.home_zips
  for delete
  to authenticated
  using (user_id = (select auth.uid()));

-- Hosted projects can grant new tables to every API role by default, so start
-- from nothing.
revoke all on table public.home_zips from public, anon, authenticated, service_role;
grant select, insert, update, delete on table public.home_zips to authenticated;
grant select on table public.home_zips to service_role;

-- ---------------------------------------------------------------------------
-- 2. The latest check of each area.
-- ---------------------------------------------------------------------------

create table public.area_checks (
  area text primary key
    constraint area_checks_area_check check (area ~ '^[0-9]{3}$'),
  checked_at timestamptz not null,
  showings_on date not null,
  theaters jsonb
    constraint area_checks_theaters_check check (jsonb_typeof(theaters) = 'array')
);

comment on table public.area_checks is
  'The latest check of which movies play in each area, the first three digits of a ZIP code. Only the server can read this table.';
comment on column public.area_checks.showings_on is
  'The one day whose showings were read.';
comment on column public.area_checks.theaters is
  'Each theater with showings that day: {"latitude", "longitude", "tmdb_ids", "unmatched_titles"}. Null when the area takes too many lookups to check, so nothing is known.';

alter table public.area_checks enable row level security;

revoke all on table public.area_checks from public, anon, authenticated, service_role;
grant select, insert, update, delete on table public.area_checks to service_role;

-- ---------------------------------------------------------------------------
-- 3. The theaters of each region.
-- ---------------------------------------------------------------------------

create table public.region_theaters (
  region text primary key
    constraint region_theaters_region_check check (region ~ '^[0-9]{2}$'),
  read_at timestamptz not null,
  theaters jsonb not null
    constraint region_theaters_theaters_check check (jsonb_typeof(theaters) = 'array')
);

comment on table public.region_theaters is
  'Which theaters exist in each region, the first two digits of a ZIP code, so that a check knows which areas have theaters near a home ZIP. Only the server can read this table.';
comment on column public.region_theaters.theaters is
  'Each theater: {"zip", "latitude", "longitude"}. The ZIP code is the theater''s own.';

alter table public.region_theaters enable row level security;

revoke all on table public.region_theaters from public, anon, authenticated, service_role;
grant select, insert, update, delete on table public.region_theaters to service_role;
