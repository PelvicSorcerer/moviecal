-- MOV-792: remember the best seats in each auditorium of a theater, for the person
-- who wrote them down, and which auditorium a time in a movie plan is in.
--
-- This only adds. No existing row or function changes.
--
-- Rules the database holds, whoever calls it:
--
-- * Only the person who saved a note can read or change it. Nobody on their lists,
--   in their circles or in their plans can, and neither can the server.
-- * A person has one note for an auditorium of a theater, and at most 200 notes.
--   They are deleted with the account.
-- * Only the server writes the auditorium of a plan's time, as it does the links.

-- ---------------------------------------------------------------------------
-- 1. Seat notes.
-- ---------------------------------------------------------------------------

create table public.seat_notes (
  id uuid primary key default extensions.gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  theater_id text not null
    constraint seat_notes_theater_id_check
    check (theater_id ~ '^\S+$' and char_length(theater_id) <= 100),
  theater_name text not null
    constraint seat_notes_theater_name_check
    check (theater_name ~ '\S' and char_length(theater_name) <= 120),
  -- Tidy, so that stray spaces can't make one auditorium look like two.
  auditorium text not null
    constraint seat_notes_auditorium_check
    check (
      auditorium = btrim(regexp_replace(auditorium, '\s+', ' ', 'g'))
      and char_length(auditorium) between 1 and 40
    ),
  layout text
    constraint seat_notes_layout_check check (layout ~ '\S' and char_length(layout) <= 1000),
  rows text not null
    constraint seat_notes_rows_check check (rows ~ '\S' and char_length(rows) <= 100),
  best_row text
    constraint seat_notes_best_row_check check (best_row ~ '\S' and char_length(best_row) <= 40)
);

comment on table public.seat_notes is
  'The best seats a person wrote down for an auditorium. Never readable by anyone else, including people on the same list, in the same circle or in the same plan. Never log one.';
comment on column public.seat_notes.theater_id is
  'The theater''s id as the showtimes screen gives it, such as "api-cinema-123". It is the source''s own, so another source has another id for the same theater.';
comment on column public.seat_notes.theater_name is
  'The theater''s name as the person saw it. Also what is left to find the theater by if its id changes.';
comment on column public.seat_notes.auditorium is
  'Without the word "Auditorium", which the server drops.';
comment on column public.seat_notes.layout is
  'What the seats look like, to recognize the auditorium on a ticket site''s seat map.';

create unique index seat_notes_same_auditorium_key
  on public.seat_notes (user_id, theater_id, lower(auditorium));

alter table public.seat_notes enable row level security;

create policy "users can view their own seat notes"
  on public.seat_notes
  for select
  to authenticated
  using (user_id = (select auth.uid()));

create policy "users can save their own seat notes"
  on public.seat_notes
  for insert
  to authenticated
  with check (user_id = (select auth.uid()));

create policy "users can change their own seat notes"
  on public.seat_notes
  for update
  to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "users can remove their own seat notes"
  on public.seat_notes
  for delete
  to authenticated
  using (user_id = (select auth.uid()));

-- Hosted projects can grant new tables to every API role by default, so start
-- from nothing. A note can't change hands, so nobody may update its person.
revoke all on table public.seat_notes from public, anon, authenticated, service_role;
grant select, insert, delete on table public.seat_notes to authenticated;
grant update (theater_id, theater_name, auditorium, layout, rows, best_row)
  on table public.seat_notes to authenticated;

-- One person's new notes take turns, or several at once could each miss the others
-- and go over the limit. It runs as the caller, who can only count their own notes.
create function public.limit_seat_notes()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('seat_notes:' || new.user_id::text, 0)
  );

  if (select count(*) from public.seat_notes as notes where notes.user_id = new.user_id) >= 200 then
    raise exception 'Too many seat notes.' using errcode = 'MC014';
  end if;

  return new;
end;
$$;

comment on function public.limit_seat_notes() is
  'Refuses a person''s 201st seat note with MC014.';

revoke all on function public.limit_seat_notes() from public, anon, authenticated, service_role;

create trigger limit_seat_notes
  before insert on public.seat_notes
  for each row execute function public.limit_seat_notes();

-- ---------------------------------------------------------------------------
-- 2. The auditorium of a plan's time.
-- ---------------------------------------------------------------------------

-- No function takes one, and clients can't write to the table, so nobody can make
-- one up. Like a link, it needs the source it came from.
alter table public.friend_plan_times
  add column auditorium text,
  add constraint friend_plan_times_auditorium_check
    check (char_length(auditorium) between 1 and 40),
  add constraint friend_plan_times_auditorium_needs_source
    check (source is not null or auditorium is null);

comment on column public.friend_plan_times.auditorium is
  'The auditorium the showtimes source gives. Null when it gives none or the time was typed in. Written only by the server, like the links.';
