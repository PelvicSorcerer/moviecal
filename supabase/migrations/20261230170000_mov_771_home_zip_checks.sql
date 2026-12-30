-- MOV-771: limit how many theater checks a person can start in a day by changing
-- their home ZIP code, and remember how many lookups the week has left.
--
-- This only adds. No existing table, row or function changes.
--
-- Rules the database holds, whoever calls it:
--
-- * Only the server can read or change any of this.
-- * A person has one row, for the latest day they started a check. It holds no ZIP
--   code or area, and it is deleted with the account.

-- ---------------------------------------------------------------------------
-- 1. The checks each person started.
-- ---------------------------------------------------------------------------

create table public.home_zip_checks (
  user_id uuid primary key references auth.users (id) on delete cascade,
  started_on date not null,
  checks integer not null
    constraint home_zip_checks_checks_check check (checks > 0)
);

comment on table public.home_zip_checks is
  'How many theater checks a person started by changing their home ZIP code, on the latest day (UTC) they started one. Only the server can read this table.';

alter table public.home_zip_checks enable row level security;

-- Hosted projects can grant new tables to every API role by default, so start
-- from nothing.
revoke all on table public.home_zip_checks from public, anon, authenticated, service_role;
grant select, insert, update, delete on table public.home_zip_checks to service_role;

-- One statement, so that requests at the same moment can't pass the limit together:
-- the second waits for the row, then sees the first one's count.
create function public.claim_home_zip_check(target_user_id uuid, daily_limit integer)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  today constant date := (now() at time zone 'utc')::date;
begin
  insert into public.home_zip_checks as claimed (user_id, started_on, checks)
  values (target_user_id, today, 1)
  on conflict (user_id) do update
  set
    started_on = excluded.started_on,
    checks = case when claimed.started_on = excluded.started_on then claimed.checks + 1 else 1 end
  where claimed.started_on <> excluded.started_on or claimed.checks < daily_limit;

  return found;
end;
$$;

comment on function public.claim_home_zip_check(uuid, integer) is
  'Counts one more check for today and returns true, or returns false when the person has started as many as the limit. 23503 when the account is gone. Server only.';

-- Hosted projects can grant new functions to every API role by default.
revoke all on function public.claim_home_zip_check(uuid, integer)
from public, anon, authenticated, service_role;
grant execute on function public.claim_home_zip_check(uuid, integer) to service_role;

-- ---------------------------------------------------------------------------
-- 2. The lookups the week has left.
-- ---------------------------------------------------------------------------

create table public.showtimes_lookups (
  id boolean primary key default true
    constraint showtimes_lookups_one_row_check check (id),
  read_at timestamptz not null,
  left_this_week integer not null
);

comment on table public.showtimes_lookups is
  'How many of the week''s lookups at API Cinéma were left when a theater check last asked. At most one row. Only the server can read this table.';

alter table public.showtimes_lookups enable row level security;

revoke all on table public.showtimes_lookups from public, anon, authenticated, service_role;
grant select, insert, update, delete on table public.showtimes_lookups to service_role;
