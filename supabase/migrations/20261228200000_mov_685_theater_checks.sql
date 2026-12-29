-- MOV-685: remember which movies have showtimes ahead in US theaters.
--
-- This only adds. No existing table, row or function changes.
--
-- One row, replaced as a whole by each complete check, so that a reader never
-- sees half of one. Without the row, nothing is known about any movie.

create table public.theater_checks (
  id boolean primary key default true
    constraint theater_checks_one_row_check check (id),
  checked_at timestamptz not null,
  playing_tmdb_ids integer[] not null,
  unmatched_titles text[] not null
);

comment on table public.theater_checks is
  'The latest complete answer to which movies have showtimes ahead in US theaters. At most one row. Only the server can read this table.';
comment on column public.theater_checks.unmatched_titles is
  'Titles that are playing but have no TMDb id at the source yet, simplified for comparing. A movie with such a title is not said to have left.';

alter table public.theater_checks enable row level security;

-- Hosted projects can grant new tables to every API role by default, so start
-- from nothing.
revoke all on table public.theater_checks from public, anon, authenticated;
grant select, insert, update, delete on table public.theater_checks to service_role;
