-- MOV-775: three gaps in 20261231010000, found in review.
--
-- * Starting a vote looks again, under the lock, whether the old one is really out of
--   movies. Someone may have just added some, and their vote would have been deleted.
-- * When every movie leaves the list at that very moment, the refusal comes before the
--   table's constraint, whose error repeats the row with its ZIP code.
-- * Checking many showings takes time in proportion to how many there are.

-- Whether a vote keeps the list from starting another. A theater vote in which every
-- movie ran out has nothing left to decide, so it gives way. Otherwise it would hold up
-- the list, also for people who can't end it.
create function public.is_watchlist_vote_under_way(target_vote_id uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select public.is_watchlist_vote_open(target_vote_id) and not (
    select coalesce(bool_and(offered.ran_out), false)
    from public.offered_watchlist_vote_movies(target_vote_id) as offered
  );
$$;

revoke all on function public.is_watchlist_vote_under_way(uuid)
from public, anon, authenticated, service_role;

-- The rest replace functions with the same signature, which keep their grants.

create or replace function public.checked_watchlist_vote_showings(new_showings jsonb)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  item jsonb;
  -- An array, because adding to jsonb copies all of it each time.
  checked jsonb[] := array[]::jsonb[];
begin
  if jsonb_typeof(new_showings) is distinct from 'array'
    or jsonb_array_length(new_showings) > 1000 then
    raise exception 'Invalid showings.' using errcode = '22023';
  end if;

  for item in select value from jsonb_array_elements(new_showings) loop
    if jsonb_typeof(item) <> 'object'
      or item - array['starts_at', 'starts_at_local', 'theater_name', 'city', 'distance_miles',
        'format', 'booking_url', 'source'] <> '{}'::jsonb
      -- A moment, so with an offset. A cast would take one without as UTC.
      or coalesce(item ->> 'starts_at', '')
        !~ '^20\d\d-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d{1,6})?)?(Z|[+-]\d\d:\d\d)$'
      or coalesce(item ->> 'starts_at_local', '') !~ '^20\d\d-\d\d-\d\dT\d\d:\d\d$'
      or coalesce(jsonb_typeof(item -> 'distance_miles'), 'null') not in ('number', 'null')
      or (item ->> 'distance_miles')::numeric not between 0 and 1000
      or item ->> 'booking_url' !~ '^https://'
      or char_length(item ->> 'booking_url') > 2000 then
      raise exception 'Invalid showings.' using errcode = '22023';
    end if;

    checked := array_append(checked, jsonb_build_object(
      'starts_at', (item ->> 'starts_at')::timestamptz,
      'starts_at_local', to_char((item ->> 'starts_at_local')::timestamp, 'YYYY-MM-DD"T"HH24:MI'),
      'theater_name', public.normalize_friend_circle_name(item ->> 'theater_name', 120),
      'city', case when btrim(item ->> 'city') <> '' then
        public.normalize_friend_circle_name(item ->> 'city', 80) end,
      'distance_miles', item -> 'distance_miles',
      'format', case when btrim(item ->> 'format') <> '' then
        public.normalize_friend_circle_name(item ->> 'format', 80) end,
      'booking_url', item ->> 'booking_url',
      'source', public.normalize_friend_circle_name(item ->> 'source', 40)
    ));
  end loop;

  return to_jsonb(checked);
exception when data_exception then
  raise exception 'Invalid showings.' using errcode = '22023';
end;
$$;

create or replace function public.watchlist_vote_showings_for_items(target_item_ids uuid[], movie_showings jsonb)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  item_showings jsonb;
begin
  if jsonb_typeof(movie_showings) is distinct from 'object' then
    raise exception 'Give each movie''s showings.' using errcode = '22023';
  end if;

  select jsonb_object_agg(
    items.id::text, public.checked_watchlist_vote_showings(movie_showings -> items.movie_id::text)
  ) into item_showings
  from public.watchlist_items as items
  where items.id = any (target_item_ids);

  -- Null when they were all taken off the list just now. Storing that would fail the
  -- table's constraint, and that error repeats the row with its ZIP code.
  if item_showings is null or exists (
    select 1 from jsonb_each(item_showings) as given (item_id, showings)
    where public.watchlist_vote_showings_ahead(given.showings) is null
  ) then
    raise exception 'Every movie needs a showing that is still ahead.' using errcode = '22023';
  end if;

  return item_showings;
end;
$$;

create or replace function public.start_watchlist_vote(
  target_watchlist_id uuid,
  asked_membership_ids uuid[],
  target_movie_ids bigint[],
  vote_place text default 'home',
  near_zip text default null,
  vote_day date default null,
  movie_showings jsonb default null
)
returns table (vote_id uuid, started boolean)
language plpgsql
security definer
set search_path = ''
as $$
declare
  own_membership_id uuid := public.own_shared_list_membership_id(target_watchlist_id);
  known_vote_id uuid;
  new_vote_id uuid;
  wanted_membership_ids uuid[];
  found_membership_ids uuid[];
  new_item_ids uuid[];
begin
  -- One start at a time on a list. NO KEY UPDATE, so that adding a movie to the list
  -- doesn't wait for this.
  perform 1 from public.watchlists as lists
  where lists.id = target_watchlist_id for no key update;

  -- Read again under the lock: a change that committed during the wait is visible.
  own_membership_id := public.own_shared_list_membership_id(target_watchlist_id);

  select votes.id into known_vote_id
  from public.watchlist_votes as votes
  where votes.watchlist_id = target_watchlist_id;

  if public.is_watchlist_vote_under_way(known_vote_id) then
    return query select known_vote_id, false;
    return;
  end if;

  -- Before the insert, because a failed constraint would repeat the row.
  if vote_place = 'theater' then
    if near_zip is null or near_zip !~ '^[0-9]{5}$' then
      raise exception 'Give a five-digit ZIP code.' using errcode = '22023';
    end if;
    -- Today somewhere: no calendar is more than a day away from UTC's.
    if vote_day is null or abs(vote_day - (clock_timestamp() at time zone 'utc')::date) > 1 then
      raise exception 'Give today''s date.' using errcode = '22023';
    end if;
  elsif vote_place is distinct from 'home' or num_nonnulls(near_zip, vote_day, movie_showings) > 0 then
    raise exception 'Only a theater vote has a ZIP code, a day and showings.' using errcode = '22023';
  end if;

  select array_agg(distinct asked.membership_id) into wanted_membership_ids
  from unnest(asked_membership_ids || own_membership_id) as asked (membership_id);

  -- Hold them: these are the people the rows below refer to.
  select array_agg(locked.id) into found_membership_ids
  from (
    select memberships.id
    from public.watchlist_memberships as memberships
    where memberships.id = any (wanted_membership_ids)
      and memberships.watchlist_id = target_watchlist_id
      and memberships.accepted_at is not null
    for key share nowait
  ) as locked;

  -- The same answer for nobody, someone invited, someone elsewhere, and an id that
  -- doesn't exist.
  if cardinality(wanted_membership_ids) < 2
    or cardinality(wanted_membership_ids) is distinct from cardinality(found_membership_ids) then
    raise exception 'Ask one or more other people on the list.' using errcode = '22023';
  end if;

  -- The old vote is over, or out of movies. Its rows first, because the delete would wait for them.
  perform 1 from public.watchlist_votes as votes
  where votes.id = known_vote_id for update nowait;
  perform 1 from public.watchlist_vote_people as people
  where people.vote_id = known_vote_id for update nowait;

  -- Read again under the lock: someone may have just added movies to it.
  if public.is_watchlist_vote_under_way(known_vote_id) then
    return query select known_vote_id, false;
    return;
  end if;

  delete from public.watchlist_votes as votes where votes.id = known_vote_id;

  -- Starting over also ends the last pick.
  perform 1 from public.watchlist_picks as picks
  where picks.watchlist_id = target_watchlist_id for update nowait;
  delete from public.watchlist_picks as picks where picks.watchlist_id = target_watchlist_id;

  new_item_ids := public.watchlist_item_ids_for_movies(target_watchlist_id, target_movie_ids);

  insert into public.watchlist_votes (watchlist_id, item_ids, place, zip, day, showings)
  values (
    target_watchlist_id, new_item_ids, vote_place, near_zip, vote_day,
    case when vote_place = 'theater' then
      public.watchlist_vote_showings_for_items(new_item_ids, movie_showings)
    end
  )
  returning id into new_vote_id;

  insert into public.watchlist_vote_people (vote_id, membership_id, user_id)
  select new_vote_id, memberships.id, memberships.user_id
  from public.watchlist_memberships as memberships
  where memberships.id = any (wanted_membership_ids);

  return query select new_vote_id, true;
end;
$$;
