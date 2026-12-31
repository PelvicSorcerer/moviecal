-- MOV-775: tonight's vote knows whether it is for home or for a theater.
--
-- A theater vote keeps the ZIP code it is near, the day, and the showings of each
-- movie. A movie whose last showing has started has run out: it counts as one taken
-- off the list does.
--
-- Rules the database holds, whoever calls it:
--
-- * A theater vote never starts with, or gets, a movie without a showing ahead.
-- * The moment comes from this database's clock, and offered_watchlist_vote_movies()
--   alone decides what has run out.
-- * The ZIP code can be someone's home. Only the people asked can read it, not the
--   rest of the list and not the service role. No refusal repeats it.
-- * Everything else about a vote is as in 20261229010000, with its rules and locks.
--
-- The server code that is live while this is applied keeps working: what it sends means
-- a vote for home, and such a vote reads exactly as before.

-- ---------------------------------------------------------------------------
-- 1. The place. Votes there already are for home.
-- ---------------------------------------------------------------------------

alter table public.watchlist_votes
  add column place text not null default 'home',
  add column zip text,
  add column day date,
  add column showings jsonb,
  add constraint watchlist_votes_place_check check (coalesce(
    case place
      when 'home' then num_nonnulls(zip, day, showings) = 0
      when 'theater' then
        zip ~ '^[0-9]{5}$' and day is not null and jsonb_typeof(showings) = 'object'
    end, false));

comment on column public.watchlist_votes.zip is
  'PRIVATE. The ZIP code a theater vote is near, which can be someone''s home. Only for the people asked. Never log it.';
comment on column public.watchlist_votes.day is
  'The calendar day of whoever started a theater vote.';
comment on column public.watchlist_votes.showings is
  'Of a theater vote: watchlist_items id to its showings, as checked_watchlist_vote_showings() returns them. PRIVATE like the ZIP code, because theaters tell where it is.';

-- By column from now on, so that the service role can't read the ZIP code or showings.
revoke select on table public.watchlist_votes from service_role;
grant select (id, watchlist_id, item_ids, started_at, place)
  on table public.watchlist_votes to service_role;

-- ---------------------------------------------------------------------------
-- 2. Private helpers. No API role may call them.
-- ---------------------------------------------------------------------------

-- The showings that haven't started, soonest first. Null when there are none.
create function public.watchlist_vote_showings_ahead(showings jsonb)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_agg(listed.showing order by (listed.showing ->> 'starts_at')::timestamptz, listed.place)
  from jsonb_array_elements(showings) with ordinality as listed (showing, place)
  where (listed.showing ->> 'starts_at')::timestamptz > clock_timestamp();
$$;

-- The movies of a vote that are still on the list. The one place that says which have
-- run out: those count for nothing but their number. In a vote for home none do.
create function public.offered_watchlist_vote_movies(target_vote_id uuid)
returns table (item_id uuid, movie_id bigint, offer_order bigint, showings jsonb, ran_out boolean)
language sql
stable
set search_path = ''
as $$
  -- Materialized, so that the clock is read once for each movie.
  with offered as materialized (
    select items.id, items.movie_id, listed.offer_order, votes.place,
      public.watchlist_vote_showings_ahead(votes.showings -> items.id::text) as showings
    from public.watchlist_votes as votes
    cross join unnest(votes.item_ids) with ordinality as listed (item_id, offer_order)
    join public.watchlist_items as items
      on items.id = listed.item_id and items.watchlist_id = votes.watchlist_id
    where votes.id = target_vote_id
  )
  select offered.id, offered.movie_id, offered.offer_order, offered.showings,
    offered.place = 'theater' and offered.showings is null
  from offered;
$$;

-- One movie's showings, checked and tidied. Anyone on the list can send them, so the
-- words are bounded and a link must be https. One refusal, which repeats nothing.
create function public.checked_watchlist_vote_showings(new_showings jsonb)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  item jsonb;
  checked jsonb := jsonb_build_array();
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

    checked := checked || jsonb_build_object(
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
    );
  end loop;

  return checked;
exception when data_exception then
  raise exception 'Invalid showings.' using errcode = '22023';
end;
$$;

-- What a theater vote stores for these items, from {"<movie id>": [showings]}. Refuses
-- an item without a showing ahead. Showings of other movies are skipped.
create function public.watchlist_vote_showings_for_items(target_item_ids uuid[], movie_showings jsonb)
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

  if exists (
    select 1 from jsonb_each(item_showings) as given (item_id, showings)
    where public.watchlist_vote_showings_ahead(given.showings) is null
  ) then
    raise exception 'Every movie needs a showing that is still ahead.' using errcode = '22023';
  end if;

  return item_showings;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Starting a vote and adding movies. New parameters have defaults, and the old
--    functions go, so that a call without them has one function it can mean.
-- ---------------------------------------------------------------------------

drop function public.start_watchlist_vote(uuid, uuid[], bigint[]);

create function public.start_watchlist_vote(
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

  -- A theater vote in which every movie ran out has nothing left to decide, so it gives
  -- way. Otherwise it would hold up the list, also for people who can't end it.
  if public.is_watchlist_vote_open(known_vote_id) and not (
    select coalesce(bool_and(offered.ran_out), false)
    from public.offered_watchlist_vote_movies(known_vote_id) as offered
  ) then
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

comment on function public.start_watchlist_vote(uuid, uuid[], bigint[], text, text, date, jsonb) is
  'Starts a vote with the signed-in person and the members they ask, for home or for a theater near a ZIP code, or returns the open one, whatever was given (started is false). One in which every movie ran out is replaced. A new vote also ends the list''s last pick.';

drop function public.add_watchlist_vote_movies(uuid, bigint[]);

create function public.add_watchlist_vote_movies(
  target_vote_id uuid,
  target_movie_ids bigint[],
  movie_showings jsonb default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  is_for_theater boolean;
  new_item_ids uuid[];
begin
  perform public.lock_watchlist_vote(target_vote_id);

  select votes.place = 'theater' into is_for_theater
  from public.watchlist_votes as votes
  where votes.id = target_vote_id;

  if not is_for_theater and movie_showings is not null then
    raise exception 'Only a theater vote has showings.' using errcode = '22023';
  end if;

  select array_agg(added.item_id order by added.place) into new_item_ids
  from public.watchlist_votes as votes
  cross join unnest(public.watchlist_item_ids_for_movies(votes.watchlist_id, target_movie_ids))
    with ordinality as added (item_id, place)
  where votes.id = target_vote_id
    and added.item_id <> all (votes.item_ids);

  -- The same request again, because its answer got lost.
  if new_item_ids is null then
    return;
  end if;

  -- So two people asking for more at the same moment get one set, not two.
  if not (select bool_and(finished) from public.counted_watchlist_vote_people(target_vote_id)) then
    raise exception 'Not everyone has finished.' using errcode = 'MC009';
  end if;

  update public.watchlist_votes as votes
  set item_ids = votes.item_ids || new_item_ids,
      -- Stays null in a vote for home.
      showings = case when is_for_theater then votes.showings
        || public.watchlist_vote_showings_for_items(new_item_ids, movie_showings) end
  where votes.id = target_vote_id;

  update public.watchlist_vote_people as people
  set finished_at = null
  where people.vote_id = target_vote_id;
end;
$$;

comment on function public.add_watchlist_vote_movies(uuid, bigint[], jsonb) is
  'Adds movies once everyone has finished, and opens the vote again for all of them. A theater vote needs their showings. Earlier answers stay. Movies already in it change nothing.';

-- As with tables, start from nothing.
revoke all on function
  public.watchlist_vote_showings_ahead(jsonb), public.offered_watchlist_vote_movies(uuid),
  public.checked_watchlist_vote_showings(jsonb),
  public.watchlist_vote_showings_for_items(uuid[], jsonb),
  public.start_watchlist_vote(uuid, uuid[], bigint[], text, text, date, jsonb),
  public.add_watchlist_vote_movies(uuid, bigint[], jsonb)
from public, anon, authenticated, service_role;

grant execute on function
  public.start_watchlist_vote(uuid, uuid[], bigint[], text, text, date, jsonb),
  public.add_watchlist_vote_movies(uuid, bigint[], jsonb)
to authenticated;

-- ---------------------------------------------------------------------------
-- 4. The functions that go by which movies are left. Same signatures, so they keep
--    their grants.
--
--    MC013: the movie's last showing in the open theater vote has started.
-- ---------------------------------------------------------------------------

create or replace function public.save_watchlist_vote_answers(target_vote_id uuid, new_answers jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  own_membership_id uuid := public.lock_watchlist_vote(target_vote_id);
begin
  if jsonb_typeof(new_answers) is distinct from 'object' or exists (
    select 1
    from jsonb_each(new_answers) as given (movie_id, answer)
    where given.movie_id !~ '^[1-9][0-9]{0,17}$'
      or given.answer not in ('"yes"'::jsonb, '"fine"'::jsonb, '"no"'::jsonb)
  ) then
    raise exception 'Answer yes, fine or no for each movie.' using errcode = '22023';
  end if;

  -- Under the vote's lock, so an answer is either in the totals or refused.
  if (select bool_and(finished) from public.counted_watchlist_vote_people(target_vote_id)) then
    raise exception 'Everyone has finished.' using errcode = 'MC008';
  end if;

  -- A movie that isn't in the vote is skipped, not refused: it may have just been
  -- taken off the list, or have run out.
  update public.watchlist_vote_people as people
  set answers = people.answers || coalesce((
    select jsonb_object_agg(offered.item_id::text, given.answer)
    from jsonb_each(new_answers) as given (movie_id, answer)
    join public.offered_watchlist_vote_movies(target_vote_id) as offered
      on offered.movie_id::text = given.movie_id and not offered.ran_out
  ), '{}')
  where people.vote_id = target_vote_id
    and people.membership_id = own_membership_id;
end;
$$;

create or replace function public.finish_watchlist_vote(target_vote_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  own_membership_id uuid := public.lock_watchlist_vote(target_vote_id);
begin
  if exists (
    select 1
    from public.offered_watchlist_vote_movies(target_vote_id) as offered
    join public.watchlist_vote_people as people
      on people.vote_id = target_vote_id and people.membership_id = own_membership_id
    where not offered.ran_out
      and not people.answers ? offered.item_id::text
  ) then
    raise exception 'Answer every movie first.' using errcode = 'MC010';
  end if;

  update public.watchlist_vote_people as people
  set finished_at = clock_timestamp()
  where people.vote_id = target_vote_id
    and people.membership_id = own_membership_id
    and people.finished_at is null;
end;
$$;

create or replace function public.read_watchlist_vote(target_watchlist_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  vote public.watchlist_votes;
  own_answers jsonb;
  all_finished boolean;
  is_for_theater boolean;
  movies jsonb;
  ran_out_count bigint;
begin
  perform public.own_shared_list_membership_id(target_watchlist_id);

  -- STABLE, so every query here sees the same moment.
  select votes.* into vote
  from public.watchlist_votes as votes
  where votes.watchlist_id = target_watchlist_id
    and public.is_watchlist_vote_open(votes.id);

  if not found then
    return null;
  end if;

  select people.answers into own_answers
  from public.counted_watchlist_vote_people(vote.id) as people
  where people.user_id = (select auth.uid());

  select bool_and(people.finished) into all_finished
  from public.counted_watchlist_vote_people(vote.id) as people;

  is_for_theater := vote.place = 'theater';

  -- Someone who wasn't asked learns who was, and no more.
  if own_answers is not null then
    select
      jsonb_agg(jsonb_build_object(
        'movie_id', offered.movie_id,
        'your_answer', own_answers -> offered.item_id::text,
        'totals', case when all_finished then (
          select jsonb_build_object(
            'yes', count(*) filter (where people.answers ->> offered.item_id::text = 'yes'),
            'fine', count(*) filter (where people.answers ->> offered.item_id::text = 'fine'),
            'no', count(*) filter (where people.answers ->> offered.item_id::text = 'no')
          )
          from public.counted_watchlist_vote_people(vote.id) as people
        ) end
      ) || case when is_for_theater then jsonb_build_object('showings', offered.showings) else '{}' end
      order by offered.offer_order) filter (where not offered.ran_out),
      count(*) filter (where offered.ran_out)
    into movies, ran_out_count
    from public.offered_watchlist_vote_movies(vote.id) as offered;
  end if;

  return jsonb_build_object(
    'id', vote.id,
    'started_at', vote.started_at,
    'you_are_in_it', own_answers is not null,
    'everyone_finished', all_finished,
    'people', (
      select jsonb_agg(jsonb_build_object(
        'membership_id', listed.membership_id,
        'display_name', listed.display_name,
        'is_you', listed.is_you,
        'finished', people.finished
      ) order by people.accepted_at, people.membership_id)
      from public.counted_watchlist_vote_people(vote.id) as people
      join public.shared_list_people(target_watchlist_id) as listed
        on listed.membership_id = people.membership_id
    ),
    'movies', coalesce(movies, '[]')
  )
  -- A vote for home reads as it did before there were others.
  || case when is_for_theater then jsonb_build_object('place', 'theater') else '{}' end
  || case when is_for_theater and own_answers is not null then
    jsonb_build_object('zip', vote.zip, 'day', vote.day, 'ran_out', ran_out_count)
  else '{}' end;
end;
$$;

comment on function public.read_watchlist_vote(uuid) is
  'The open vote on a shared list, or null. Only the caller''s own answers, and totals only once everyone has finished. A theater vote also has its place, and for the people asked its ZIP code, its day, how many movies ran out, and the showings still ahead.';

create or replace function public.set_watchlist_pick(target_watchlist_id uuid, target_movie_id bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  own_membership_id uuid := public.own_shared_list_membership_id(target_watchlist_id);
  picked_item_ids uuid[];
begin
  perform 1 from public.watchlists as lists
  where lists.id = target_watchlist_id for no key update;

  own_membership_id := public.own_shared_list_membership_id(target_watchlist_id);
  picked_item_ids := public.watchlist_item_ids_for_movies(target_watchlist_id, array[target_movie_id]);

  -- Someone chose it from a screen that was open for a while.
  if exists (
    select 1
    from public.watchlist_votes as votes
    cross join lateral public.offered_watchlist_vote_movies(votes.id) as offered
    where votes.watchlist_id = target_watchlist_id
      and public.is_watchlist_vote_open(votes.id)
      and offered.item_id = picked_item_ids[1]
      and offered.ran_out
  ) then
    raise exception 'Its last showing has started.' using errcode = 'MC013';
  end if;

  perform 1 from public.watchlist_memberships as memberships
  where memberships.id = own_membership_id for key share nowait;
  if not found then
    raise exception 'Watchlist access denied.' using errcode = '42501';
  end if;
  perform 1 from public.watchlist_picks as picks
  where picks.watchlist_id = target_watchlist_id for update nowait;

  insert into public.watchlist_picks as picks (watchlist_id, item_id, picked_by)
  values (target_watchlist_id, picked_item_ids[1], own_membership_id)
  on conflict (watchlist_id) do update
  set item_id = excluded.item_id,
      picked_by = excluded.picked_by,
      picked_at = excluded.picked_at;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. How many times a day each person had theaters looked up for a vote.
-- ---------------------------------------------------------------------------

create table public.vote_theater_lookups (
  user_id uuid primary key references auth.users (id) on delete cascade,
  looked_up_on date not null,
  lookups integer not null
    constraint vote_theater_lookups_lookups_check check (lookups > 0)
);

comment on table public.vote_theater_lookups is
  'How many theater lookups a person caused by starting or extending votes, on the latest day (UTC) they did. Never where. Only the server can read this table.';

alter table public.vote_theater_lookups enable row level security;

revoke all on table public.vote_theater_lookups from public, anon, authenticated, service_role;
grant select, insert, update, delete on table public.vote_theater_lookups to service_role;

-- One statement, like claim_home_zip_check(), so that requests at the same moment
-- can't pass the limit together.
create function public.claim_vote_theater_lookup(target_user_id uuid, daily_limit integer)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  today constant date := (now() at time zone 'utc')::date;
begin
  insert into public.vote_theater_lookups as claimed (user_id, looked_up_on, lookups)
  select target_user_id, today, 1 where daily_limit > 0
  on conflict (user_id) do update
  set
    looked_up_on = excluded.looked_up_on,
    lookups = case when claimed.looked_up_on = excluded.looked_up_on then claimed.lookups + 1 else 1 end
  where claimed.looked_up_on <> excluded.looked_up_on or claimed.lookups < daily_limit;

  return found;
end;
$$;

comment on function public.claim_vote_theater_lookup(uuid, integer) is
  'Counts one more theater lookup for today and returns true, or returns false when the person has had as many as the limit. 23503 when the account is gone. Server only.';

revoke all on function public.claim_vote_theater_lookup(uuid, integer)
from public, anon, authenticated, service_role;
grant execute on function public.claim_vote_theater_lookup(uuid, integer) to service_role;
