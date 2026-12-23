-- MOV-533: each person's private record of the movies they have watched.
--
-- The mark belongs to a person and a movie, not to a watchlist item: marking a
-- movie on a shared list must not change that list for its other members, and
-- the same movie counts as watched on every list the person can see.

create table public.watched_movies (
  user_id uuid not null references auth.users (id) on delete cascade,
  movie_id bigint not null references public.movies (id) on delete cascade,
  watched_at timestamptz not null default now(),
  constraint watched_movies_pkey primary key (user_id, movie_id)
);

comment on table public.watched_movies is
  'Private per-person watched marks. Never readable by other members of a shared watchlist.';

-- The primary key covers lookups by person; this one covers the movie cascade.
create index watched_movies_movie_id_idx on public.watched_movies (movie_id);

alter table public.watched_movies enable row level security;

create policy "users can view their own watched movies"
  on public.watched_movies
  for select
  to authenticated
  using (user_id = (select auth.uid()));

create policy "users can mark movies as watched for themselves"
  on public.watched_movies
  for insert
  to authenticated
  with check (user_id = (select auth.uid()));

create policy "users can clear their own watched marks"
  on public.watched_movies
  for delete
  to authenticated
  using (user_id = (select auth.uid()));

-- Hosted projects can grant new tables to every API role by default, so start
-- from nothing. There is no update: a mark is added or removed.
revoke all on table public.watched_movies from public, anon, authenticated;
grant select, insert, delete on table public.watched_movies to authenticated;
grant select, insert, update, delete on table public.watched_movies to service_role;
