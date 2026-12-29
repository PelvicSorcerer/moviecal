-- MOV-714: tonight's vote. People on a shared list privately answer yes, fine or no
-- for a few movies on it, and once everyone has finished they see the totals.
--
-- This only adds. No existing table, row, or function changes.
--
-- Rules the database holds, whoever calls it:
--
-- * Nobody can read another person's answers. No client can read these tables, no
--   function returns someone else's answer, and even the service role can't read
--   the column. Totals come only once everyone in the vote has finished.
-- * People are places on the list (memberships), not accounts. Leaving, being
--   removed, deleting the list and deleting an account all delete the membership,
--   and the foreign keys below clear the person's name, place and answers. No
--   trigger is involved.
-- * A list's owner may update its memberships, so a place also remembers the account
--   it was made for. It counts only while the membership is still that account's, on
--   that list, and accepted. Handing a membership to someone else hands over nothing.
-- * Every function acts as the signed-in person. A list or a vote that doesn't exist
--   and one they may not touch get the same refusal, before any lock.
--
-- Locks. A function waits for one lock only, its first (the list or the vote). Rows
-- it takes after that with NOWAIT: if someone is leaving at that very moment it fails
-- with 55P03, changes nothing, and can be tried again. So nothing here can deadlock
-- with leaving, with deleting a list or an account, or with the handover of a list,
-- and none of those ever fails because of a vote.

-- ---------------------------------------------------------------------------
-- 1. Tables. No signed-in client can touch them directly.
-- ---------------------------------------------------------------------------

create table public.watchlist_member_names (
  -- ON UPDATE CASCADE here and below, so that a change of a membership's id, which
  -- its list's owner can make, keeps working as it does today.
  membership_id uuid primary key
    references public.watchlist_memberships (id) on delete cascade on update cascade,
  watchlist_id uuid not null,
  user_id uuid not null,
  display_name text not null,
  constraint watchlist_member_names_display_name_check
    check (display_name = btrim(display_name) and char_length(display_name) between 1 and 40)
);

comment on table public.watchlist_member_names is
  'The name each person chose for themselves on a shared list. Not a column of watchlist_memberships, because a list''s owner can update those rows. No signed-in client can read this table.';

create table public.watchlist_votes (
  id uuid primary key default extensions.gen_random_uuid(),
  watchlist_id uuid not null unique references public.watchlists (id) on delete cascade,
  item_ids uuid[] not null,
  started_at timestamptz not null default clock_timestamp()
);

comment on table public.watchlist_votes is
  'The latest vote on each shared list. Ending it deletes it, and starting another replaces one that is over.';
comment on column public.watchlist_votes.item_ids is
  'The watchlist_items offered, in order. Not foreign keys: an item that is no longer on the list just doesn''t count, and removing it never waits for a vote.';

create table public.watchlist_vote_people (
  vote_id uuid not null references public.watchlist_votes (id) on delete cascade,
  membership_id uuid not null
    references public.watchlist_memberships (id) on delete cascade on update cascade,
  user_id uuid not null,
  answers jsonb not null default '{}',
  finished_at timestamptz,
  primary key (vote_id, membership_id)
);

comment on table public.watchlist_vote_people is
  'Who was asked in a vote, and what they answered.';
comment on column public.watchlist_vote_people.answers is
  'PRIVATE. watchlist_items id to yes, fine or no. Never return or log another person''s.';
comment on column public.watchlist_vote_people.finished_at is
  'When they said they had finished. Null again when movies are added.';

create index watchlist_vote_people_membership_id_idx
  on public.watchlist_vote_people (membership_id);

create table public.watchlist_picks (
  watchlist_id uuid primary key references public.watchlists (id) on delete cascade,
  item_id uuid not null,
  picked_by uuid
    references public.watchlist_memberships (id) on delete set null on update cascade,
  picked_at timestamptz not null default clock_timestamp()
);

comment on table public.watchlist_picks is
  'The latest movie picked on each shared list. item_id is not a foreign key, for the same reason as in watchlist_votes.';

create index watchlist_picks_picked_by_idx on public.watchlist_picks (picked_by);

alter table public.watchlist_member_names enable row level security;
alter table public.watchlist_votes enable row level security;
alter table public.watchlist_vote_people enable row level security;
alter table public.watchlist_picks enable row level security;

-- Hosted projects can grant new tables to every API role by default, so start
-- from nothing. The server may read who is in a vote, never what they answered.
revoke all on table public.watchlist_member_names from public, anon, authenticated, service_role;
revoke all on table public.watchlist_votes from public, anon, authenticated, service_role;
revoke all on table public.watchlist_vote_people from public, anon, authenticated, service_role;
revoke all on table public.watchlist_picks from public, anon, authenticated, service_role;

grant select on table public.watchlist_member_names to service_role;
grant select on table public.watchlist_votes to service_role;
grant select (vote_id, membership_id, user_id, finished_at)
  on table public.watchlist_vote_people to service_role;
grant select on table public.watchlist_picks to service_role;

-- ---------------------------------------------------------------------------
-- 2. Private helpers for the functions below. No API role may call them.
-- ---------------------------------------------------------------------------

-- The signed-in person's accepted membership of a shared list, or a refusal: the
-- same one for a personal list, a list they aren't on, and one that doesn't exist.
create function public.own_shared_list_membership_id(target_watchlist_id uuid)
returns uuid
language plpgsql
stable
set search_path = ''
as $$
declare
  own_membership_id uuid;
begin
  select memberships.id into own_membership_id
  from public.watchlist_memberships as memberships
  join public.watchlists as lists on lists.id = memberships.watchlist_id
  where memberships.watchlist_id = target_watchlist_id
    and memberships.user_id = (select auth.uid())
    and memberships.accepted_at is not null
    and lists.kind = 'shared';

  if not found then
    raise exception 'Watchlist access denied.' using errcode = '42501';
  end if;

  return own_membership_id;
end;
$$;

-- Everyone who counts in a vote. Whoever left has no row here any more.
create function public.counted_watchlist_vote_people(target_vote_id uuid)
returns table (membership_id uuid, user_id uuid, answers jsonb, finished boolean, accepted_at timestamptz)
language sql
stable
set search_path = ''
as $$
  select people.membership_id, people.user_id, people.answers,
    people.finished_at is not null, memberships.accepted_at
  from public.watchlist_votes as votes
  join public.watchlist_vote_people as people on people.vote_id = votes.id
  join public.watchlist_memberships as memberships
    on memberships.id = people.membership_id
    and memberships.watchlist_id = votes.watchlist_id
    and memberships.user_id = people.user_id
    and memberships.accepted_at is not null
  where votes.id = target_vote_id;
$$;

-- The one place that says how long a vote and a pick last.
create function public.is_still_tonight(since timestamptz)
returns boolean
language sql
stable
set search_path = ''
as $$
  select since > clock_timestamp() - interval '12 hours';
$$;

-- Not over: less than 12 hours old, with at least two people left.
create function public.is_watchlist_vote_open(target_vote_id uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select exists (
    select 1 from public.watchlist_votes as votes
    where votes.id = target_vote_id and public.is_still_tonight(votes.started_at)
  ) and (select count(*) >= 2 from public.counted_watchlist_vote_people(target_vote_id));
$$;

-- Locks a vote for a change by the signed-in person, and returns their membership
-- id. Refuses unless they are in it and it isn't over.
create function public.lock_watchlist_vote(target_vote_id uuid)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  own_membership_id uuid;
begin
  -- Before the lock, so that an outsider never waits for a vote they can't know of.
  if not exists (
    select 1 from public.counted_watchlist_vote_people(target_vote_id) as people
    where people.user_id = (select auth.uid())
  ) then
    raise exception 'Vote access denied.' using errcode = '42501';
  end if;

  perform 1 from public.watchlist_votes as votes
  where votes.id = target_vote_id for update;

  -- Read again under the lock: a change that committed during the wait is visible.
  select people.membership_id into own_membership_id
  from public.counted_watchlist_vote_people(target_vote_id) as people
  where people.user_id = (select auth.uid());

  -- Hold the caller's membership and everyone's place, so that nothing after this
  -- has to wait. Leaving deletes the membership first, and then the place.
  perform 1 from public.watchlist_memberships as memberships
  where memberships.id = own_membership_id for key share nowait;

  if not found then
    raise exception 'Vote access denied.' using errcode = '42501';
  end if;

  perform 1 from public.watchlist_vote_people as people
  where people.vote_id = target_vote_id for update nowait;

  if not public.is_watchlist_vote_open(target_vote_id) then
    raise exception 'This vote is over.' using errcode = 'MC007';
  end if;

  return own_membership_id;
end;
$$;

-- The list's items for these movies, in the order given and each once. Refuses a
-- movie that isn't on the list.
create function public.watchlist_item_ids_for_movies(target_watchlist_id uuid, target_movie_ids bigint[])
returns uuid[]
language plpgsql
stable
set search_path = ''
as $$
declare
  found_item_ids uuid[];
  wanted integer;
begin
  select count(distinct movies.movie_id) into wanted
  from unnest(target_movie_ids) as movies (movie_id);

  select array_agg(items.id order by wanted_movies.place) into found_item_ids
  from (
    select movies.movie_id, min(movies.place) as place
    from unnest(target_movie_ids) with ordinality as movies (movie_id, place)
    group by movies.movie_id
  ) as wanted_movies
  join public.watchlist_items as items
    on items.watchlist_id = target_watchlist_id and items.movie_id = wanted_movies.movie_id;

  if wanted not between 1 and 50
    or array_position(target_movie_ids, null) is not null
    or cardinality(found_item_ids) is distinct from wanted then
    raise exception 'Give 1 to 50 movies that are on the list.' using errcode = '22023';
  end if;

  return found_item_ids;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. The functions a signed-in person calls.
--
--    MC007: the vote is over.
--    MC008: everyone has finished, so answers can't change.
--    MC009: not everyone has finished, so movies can't be added.
--    MC010: a movie has no answer from them yet, so they can't finish.
--    55P03: someone is leaving at this moment. Try again.
-- ---------------------------------------------------------------------------

create function public.set_watchlist_member_name(target_watchlist_id uuid, member_name text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  own_membership_id uuid := public.own_shared_list_membership_id(target_watchlist_id);
begin
  -- Holds off leaving. This is the only lock it can wait for, apart from the same
  -- person's other call, which by then waits for nothing.
  perform 1 from public.watchlist_memberships as memberships
  where memberships.id = own_membership_id and memberships.watchlist_id = target_watchlist_id
    and memberships.user_id = (select auth.uid()) and memberships.accepted_at is not null
  for key share;

  if not found then
    raise exception 'Watchlist access denied.' using errcode = '42501';
  end if;

  insert into public.watchlist_member_names (membership_id, watchlist_id, user_id, display_name)
  values (
    own_membership_id, target_watchlist_id, (select auth.uid()),
    public.normalize_friend_circle_name(member_name, 40)
  )
  on conflict (membership_id) do update
  set watchlist_id = excluded.watchlist_id,
      user_id = excluded.user_id,
      display_name = excluded.display_name;
end;
$$;

comment on function public.set_watchlist_member_name(uuid, text) is
  'Sets the signed-in person''s own name on a shared list. Trimmed, 1 to 40 characters.';

create function public.shared_list_people(target_watchlist_id uuid)
returns table (membership_id uuid, display_name text, is_you boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.own_shared_list_membership_id(target_watchlist_id);

  return query
  select memberships.id, names.display_name, memberships.user_id = (select auth.uid())
  from public.watchlist_memberships as memberships
  left join public.watchlist_member_names as names
    on names.membership_id = memberships.id
    and names.watchlist_id = memberships.watchlist_id
    and names.user_id = memberships.user_id
  where memberships.watchlist_id = target_watchlist_id
    and memberships.accepted_at is not null
  order by memberships.accepted_at, memberships.id;
end;
$$;

comment on function public.shared_list_people(uuid) is
  'The accepted members of a shared list the signed-in person is on: membership id, the name they chose or null, and which one is the caller. Never an account id or email.';

create function public.start_watchlist_vote(
  target_watchlist_id uuid,
  asked_membership_ids uuid[],
  target_movie_ids bigint[]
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

  if public.is_watchlist_vote_open(known_vote_id) then
    return query select known_vote_id, false;
    return;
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

  -- The old vote is over. Its rows first, because the delete would wait for them.
  perform 1 from public.watchlist_votes as votes
  where votes.id = known_vote_id for update nowait;
  perform 1 from public.watchlist_vote_people as people
  where people.vote_id = known_vote_id for update nowait;
  delete from public.watchlist_votes as votes where votes.id = known_vote_id;

  -- Starting over also ends the last pick.
  perform 1 from public.watchlist_picks as picks
  where picks.watchlist_id = target_watchlist_id for update nowait;
  delete from public.watchlist_picks as picks where picks.watchlist_id = target_watchlist_id;

  insert into public.watchlist_votes (watchlist_id, item_ids)
  values (
    target_watchlist_id,
    public.watchlist_item_ids_for_movies(target_watchlist_id, target_movie_ids)
  )
  returning id into new_vote_id;

  insert into public.watchlist_vote_people (vote_id, membership_id, user_id)
  select new_vote_id, memberships.id, memberships.user_id
  from public.watchlist_memberships as memberships
  where memberships.id = any (wanted_membership_ids);

  return query select new_vote_id, true;
end;
$$;

comment on function public.start_watchlist_vote(uuid, uuid[], bigint[]) is
  'Starts a vote with the signed-in person and the members they ask, or returns the open one, whatever was given (started is false). A new vote also ends the list''s last pick.';

create function public.save_watchlist_vote_answers(target_vote_id uuid, new_answers jsonb)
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
  -- taken off the list.
  update public.watchlist_vote_people as people
  set answers = people.answers || coalesce((
    select jsonb_object_agg(items.id::text, given.answer)
    from jsonb_each(new_answers) as given (movie_id, answer)
    join public.watchlist_votes as votes on votes.id = target_vote_id
    join public.watchlist_items as items
      on items.watchlist_id = votes.watchlist_id
      and items.id = any (votes.item_ids)
      and items.movie_id::text = given.movie_id
  ), '{}')
  where people.vote_id = target_vote_id
    and people.membership_id = own_membership_id;
end;
$$;

comment on function public.save_watchlist_vote_answers(uuid, jsonb) is
  'Saves the signed-in person''s answers, given as {"<movie id>": "yes" | "fine" | "no"}. Movies not named keep their answer. MC008 once everyone has finished.';

create function public.finish_watchlist_vote(target_vote_id uuid)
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
    from public.watchlist_votes as votes
    join public.watchlist_items as items
      on items.watchlist_id = votes.watchlist_id and items.id = any (votes.item_ids)
    join public.watchlist_vote_people as people
      on people.vote_id = votes.id and people.membership_id = own_membership_id
    where votes.id = target_vote_id
      and not people.answers ? items.id::text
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

comment on function public.finish_watchlist_vote(uuid) is
  'Says that the signed-in person has answered every movie. Repeating it changes nothing. The totals open once everyone has.';

create function public.add_watchlist_vote_movies(target_vote_id uuid, target_movie_ids bigint[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_item_ids uuid[];
begin
  perform public.lock_watchlist_vote(target_vote_id);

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
  set item_ids = votes.item_ids || new_item_ids
  where votes.id = target_vote_id;

  update public.watchlist_vote_people as people
  set finished_at = null
  where people.vote_id = target_vote_id;
end;
$$;

comment on function public.add_watchlist_vote_movies(uuid, bigint[]) is
  'Adds movies once everyone has finished, and opens the vote again for all of them. Earlier answers stay. Movies already in it change nothing.';

create function public.end_watchlist_vote(target_vote_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    perform public.lock_watchlist_vote(target_vote_id);
  exception when insufficient_privilege or sqlstate 'MC007' then
    return false;
  end;

  delete from public.watchlist_votes as votes where votes.id = target_vote_id;
  return true;
end;
$$;

comment on function public.end_watchlist_vote(uuid) is
  'Deletes a vote the signed-in person is in, with every answer. False if there is no open vote of theirs with that id. Leaves tonight''s pick.';

create function public.read_watchlist_vote(target_watchlist_id uuid)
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
    -- Someone who wasn't asked learns who was, and no more.
    'movies', case when own_answers is null then '[]'::jsonb else coalesce((
      select jsonb_agg(jsonb_build_object(
        'movie_id', items.movie_id,
        'your_answer', own_answers -> items.id::text,
        'totals', case when all_finished then (
          select jsonb_build_object(
            'yes', count(*) filter (where people.answers ->> items.id::text = 'yes'),
            'fine', count(*) filter (where people.answers ->> items.id::text = 'fine'),
            'no', count(*) filter (where people.answers ->> items.id::text = 'no')
          )
          from public.counted_watchlist_vote_people(vote.id) as people
        ) end
      ) order by offered.place)
      from unnest(vote.item_ids) with ordinality as offered (item_id, place)
      join public.watchlist_items as items
        on items.id = offered.item_id and items.watchlist_id = target_watchlist_id
    ), '[]') end
  );
end;
$$;

comment on function public.read_watchlist_vote(uuid) is
  'The open vote on a shared list, or null. Only the caller''s own answers, and totals only once everyone has finished.';

create function public.set_watchlist_pick(target_watchlist_id uuid, target_movie_id bigint)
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

comment on function public.set_watchlist_pick(uuid, bigint) is
  'Sets tonight''s pick on a shared list, with or without a vote. Any accepted member can, and a later pick replaces it.';

create function public.read_watchlist_pick(target_watchlist_id uuid)
returns table (movie_id bigint, picked_at timestamptz, picked_by_membership_id uuid)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.own_shared_list_membership_id(target_watchlist_id);

  return query
  select items.movie_id, picks.picked_at, memberships.id
  from public.watchlist_picks as picks
  join public.watchlist_items as items
    on items.id = picks.item_id and items.watchlist_id = picks.watchlist_id
  left join public.watchlist_memberships as memberships
    on memberships.id = picks.picked_by
    and memberships.watchlist_id = picks.watchlist_id
    and memberships.accepted_at is not null
  where picks.watchlist_id = target_watchlist_id
    and public.is_still_tonight(picks.picked_at);
end;
$$;

comment on function public.read_watchlist_pick(uuid) is
  'Tonight''s pick on a shared list, or no row. picked_by_membership_id is null once that person has left.';

-- ---------------------------------------------------------------------------
-- 4. Who may call what. As with tables, start from nothing.
-- ---------------------------------------------------------------------------

revoke all on function
  public.own_shared_list_membership_id(uuid), public.counted_watchlist_vote_people(uuid),
  public.is_still_tonight(timestamptz), public.is_watchlist_vote_open(uuid),
  public.lock_watchlist_vote(uuid), public.watchlist_item_ids_for_movies(uuid, bigint[]),
  public.set_watchlist_member_name(uuid, text), public.shared_list_people(uuid),
  public.start_watchlist_vote(uuid, uuid[], bigint[]),
  public.save_watchlist_vote_answers(uuid, jsonb), public.finish_watchlist_vote(uuid),
  public.add_watchlist_vote_movies(uuid, bigint[]), public.end_watchlist_vote(uuid),
  public.read_watchlist_vote(uuid), public.set_watchlist_pick(uuid, bigint),
  public.read_watchlist_pick(uuid)
from public, anon, authenticated, service_role;

grant execute on function
  public.set_watchlist_member_name(uuid, text), public.shared_list_people(uuid),
  public.start_watchlist_vote(uuid, uuid[], bigint[]),
  public.save_watchlist_vote_answers(uuid, jsonb), public.finish_watchlist_vote(uuid),
  public.add_watchlist_vote_movies(uuid, bigint[]), public.end_watchlist_vote(uuid),
  public.read_watchlist_vote(uuid), public.set_watchlist_pick(uuid, bigint),
  public.read_watchlist_pick(uuid)
to authenticated;
