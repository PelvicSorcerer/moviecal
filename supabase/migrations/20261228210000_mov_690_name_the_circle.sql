-- MOV-690: let every friends circle function say which circle it means, before a
-- person can be in several (MOV-691).
--
-- No table and no row changes. A person is still in one circle at most, and for
-- them every function that existed before gives what it gave.
--
-- Rules the database holds, whoever calls it:
--
-- * Functions without a circle act on the first one: the circle the person joined
--   earliest. current_friend_circle_id() alone decides which that is. App builds up
--   to 17 can't say which circle they mean, so these functions stay.
-- * Functions that name a circle refuse one the caller isn't in exactly as one that
--   doesn't exist: 42501, without locking or waiting for it.
-- * They have names of their own. As overloads, a call that lost its circle would
--   quietly act on the first one instead of failing.
-- * Every lock rule of MOV-636, MOV-643 and MOV-657 stays: wait for one lock only,
--   the circle or the plan, then take the rows of people with NOWAIT.

-- ---------------------------------------------------------------------------
-- 1. Which circles a person is in.
-- ---------------------------------------------------------------------------

create function public.current_friend_circle_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select members.circle_id
  from public.friend_circle_members as members
  where members.user_id = (select auth.uid())
  order by members.joined_at, members.id;
$$;

comment on function public.current_friend_circle_ids() is
  'Every circle of the signed-in person, in the order they joined them.';

create or replace function public.current_friend_circle_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select members.circle_id
  from public.friend_circle_members as members
  where members.user_id = (select auth.uid())
  order by members.joined_at, members.id
  limit 1;
$$;

comment on function public.current_friend_circle_id() is
  'The signed-in person''s first circle, the one they joined earliest, or null. Every function that takes no circle acts on this one.';

alter policy "members can view their friend circle"
  on public.friend_circles
  using (id in (select public.current_friend_circle_ids()));

alter policy "members can view the people in their friend circle"
  on public.friend_circle_members
  using (circle_id in (select public.current_friend_circle_ids()));

-- ---------------------------------------------------------------------------
-- 2. The invite link, removing, and leaving.
-- ---------------------------------------------------------------------------

-- Private. Locks the named circle and returns its id, or refuses unless the
-- signed-in person is in charge of it.
create function public.lock_named_friend_circle_in_charge(target_circle_id uuid)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  actor_user_id uuid := public.require_friend_circle_actor();
  own_circle_id uuid;
  in_charge_user_id uuid;
begin
  -- Null unless they are in it, so that a stranger's circle is never locked.
  select members.circle_id
  into own_circle_id
  from public.friend_circle_members as members
  where members.user_id = actor_user_id
    and members.circle_id = target_circle_id;

  perform 1
  from public.friend_circles as circles
  where circles.id = own_circle_id
  for update;

  -- Read under the lock: a change that committed during the wait is visible.
  select members.user_id
  into in_charge_user_id
  from public.friend_circle_members as members
  where members.circle_id = own_circle_id
  order by members.joined_at, members.id
  limit 1;

  if in_charge_user_id is distinct from actor_user_id then
    raise exception 'Friends circle access denied.' using errcode = '42501';
  end if;

  return own_circle_id;
end;
$$;

create function public.rotate_named_friend_circle_invite_link(
  target_circle_id uuid,
  new_token_hash text
)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  own_circle_id uuid;
  new_expires_at timestamptz;
begin
  if new_token_hash is not null and new_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid invite hash.' using errcode = '22023';
  end if;

  own_circle_id := public.lock_named_friend_circle_in_charge(target_circle_id);

  update public.friend_circle_invite_links as links
  set revoked_at = now()
  where links.circle_id = own_circle_id
    and links.revoked_at is null;

  if new_token_hash is not null then
    insert into public.friend_circle_invite_links (circle_id, token_hash)
    values (own_circle_id, new_token_hash)
    returning expires_at into new_expires_at;
  end if;

  return new_expires_at;
end;
$$;

comment on function public.rotate_named_friend_circle_invite_link(uuid, text) is
  'Replaces the named circle''s invite link and returns when the new one expires. A null hash only revokes, and returns null. Person in charge of that circle only.';

create or replace function public.rotate_friend_circle_invite_link(new_token_hash text)
returns timestamptz
language sql
security definer
set search_path = ''
as $$
  select public.rotate_named_friend_circle_invite_link(
    public.current_friend_circle_id(), new_token_hash
  );
$$;

create function public.remove_named_friend_circle_member(
  target_circle_id uuid,
  target_member_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  own_circle_id uuid := public.lock_named_friend_circle_in_charge(target_circle_id);
begin
  delete from public.friend_circle_members as members
  where members.id = target_member_id
    and members.circle_id = own_circle_id;

  return found;
end;
$$;

comment on function public.remove_named_friend_circle_member(uuid, uuid) is
  'Removes someone from the named circle. False if no such member is in it. Person in charge of that circle only.';

create or replace function public.remove_friend_circle_member(target_member_id uuid)
returns boolean
language sql
security definer
set search_path = ''
as $$
  select public.remove_named_friend_circle_member(
    public.current_friend_circle_id(), target_member_id
  );
$$;

-- Both of its callers now use the one above.
drop function public.lock_friend_circle_in_charge();

-- Private. Takes the signed-in person out of a circle. False if they weren't in it,
-- or no longer were once the wait for it was over.
create function public.delete_own_friend_circle_member(target_circle_id uuid)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  actor_user_id uuid := public.require_friend_circle_actor();
  own_circle_id uuid;
begin
  select members.circle_id
  into own_circle_id
  from public.friend_circle_members as members
  where members.user_id = actor_user_id
    and members.circle_id = target_circle_id;

  perform 1
  from public.friend_circles as circles
  where circles.id = own_circle_id
  for update;

  delete from public.friend_circle_members as members
  where members.user_id = actor_user_id
    and members.circle_id = own_circle_id;

  return found;
end;
$$;

create function public.leave_named_friend_circle(target_circle_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.delete_own_friend_circle_member(target_circle_id) then
    raise exception 'Friends circle access denied.' using errcode = '42501';
  end if;
end;
$$;

comment on function public.leave_named_friend_circle(uuid) is
  'Takes the signed-in person out of the named circle, and no other. 42501 if they aren''t in it.';

create or replace function public.leave_friend_circle()
returns boolean
language sql
security definer
set search_path = ''
as $$
  select public.delete_own_friend_circle_member(public.current_friend_circle_id());
$$;

comment on function public.leave_friend_circle() is
  'Takes the signed-in person out of their first circle. False if they were in none.';

-- ---------------------------------------------------------------------------
-- 3. The lists that count, circle by circle.
-- ---------------------------------------------------------------------------

-- Locks: see set_friend_circle_list_counts() in MOV-657, whose body this is. It
-- waits for the circle only, and takes the member and the membership with NOWAIT.
create function public.set_named_friend_circle_list_counts(
  target_circle_id uuid,
  target_watchlist_id uuid,
  counts boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_user_id uuid := public.require_friend_circle_actor();
  own_circle_id uuid;
  own_member_id uuid;
  own_membership_id uuid;
begin
  if counts is null then
    raise exception 'Say whether the list counts.' using errcode = '22023';
  end if;

  select members.circle_id
  into own_circle_id
  from public.friend_circle_members as members
  where members.user_id = actor_user_id
    and members.circle_id = target_circle_id;

  perform 1
  from public.friend_circles as circles
  where circles.id = own_circle_id
  for key share;

  -- Read under the lock: a change that committed during the wait is visible.
  select members.id
  into own_member_id
  from public.friend_circle_members as members
  where members.user_id = actor_user_id
    and members.circle_id = own_circle_id
  for key share nowait;

  if own_member_id is not null then
    select memberships.id
    into own_membership_id
    from public.watchlist_memberships as memberships
    where memberships.watchlist_id = target_watchlist_id
      and memberships.user_id = actor_user_id
      and memberships.accepted_at is not null
      and exists (
        select 1
        from public.watchlists as lists
        where lists.id = memberships.watchlist_id
          and lists.kind = 'shared'
      )
    for key share nowait;
  end if;

  -- The same answer for a circle they aren't in, a personal list, a list they aren't
  -- on, and a circle or list that doesn't exist.
  if own_membership_id is null then
    raise exception 'Friends circle access denied.' using errcode = '42501';
  end if;

  if counts then
    insert into public.friend_circle_counted_lists (member_id, membership_id, watchlist_id)
    values (own_member_id, own_membership_id, target_watchlist_id)
    on conflict (member_id, membership_id) do update
    set watchlist_id = excluded.watchlist_id;
  else
    delete from public.friend_circle_counted_lists as counted
    where counted.member_id = own_member_id
      and counted.membership_id = own_membership_id;
  end if;
end;
$$;

comment on function public.set_named_friend_circle_list_counts(uuid, uuid, boolean) is
  'Turns one shared list on or off for the signed-in person in the named circle, and no other. Repeating it changes nothing. 42501 unless they are in that circle and an accepted member of that shared list.';

create or replace function public.set_friend_circle_list_counts(
  target_watchlist_id uuid,
  counts boolean
)
returns void
language sql
security definer
set search_path = ''
as $$
  select public.set_named_friend_circle_list_counts(
    public.current_friend_circle_id(), target_watchlist_id, counts
  );
$$;

-- Private. The lists the signed-in person counts in a circle; none if they aren't in it.
create function public.own_friend_circle_counted_list_ids(target_circle_id uuid)
returns setof uuid
language sql
stable
set search_path = ''
as $$
  -- The same conditions as in shared_movies_in_friend_circles().
  select counted.watchlist_id
  from public.friend_circle_members as members
  join public.friend_circle_counted_lists as counted on counted.member_id = members.id
  join public.watchlist_memberships as memberships
    on memberships.id = counted.membership_id
    and memberships.watchlist_id = counted.watchlist_id
    and memberships.user_id = members.user_id
    and memberships.accepted_at is not null
  where members.user_id = (select auth.uid())
    and members.circle_id = target_circle_id;
$$;

create function public.named_friend_circle_counted_list_ids(target_circle_id uuid)
returns setof uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  actor_user_id uuid := public.require_friend_circle_actor();
begin
  -- An empty answer would look like a circle in which no list counts.
  if not exists (
    select 1
    from public.friend_circle_members as members
    where members.user_id = actor_user_id
      and members.circle_id = target_circle_id
  ) then
    raise exception 'Friends circle access denied.' using errcode = '42501';
  end if;

  return query select public.own_friend_circle_counted_list_ids(target_circle_id);
end;
$$;

comment on function public.named_friend_circle_counted_list_ids(uuid) is
  'The shared lists the signed-in person counts in the named circle. The personal list always counts and is not in it. 42501 if they aren''t in that circle.';

create or replace function public.current_friend_circle_counted_list_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select public.own_friend_circle_counted_list_ids(public.current_friend_circle_id());
$$;

comment on function public.current_friend_circle_counted_list_ids() is
  'The shared lists the signed-in person counts in their first circle. The personal list always counts and is not in it.';

-- ---------------------------------------------------------------------------
-- 4. Movies in common.
-- ---------------------------------------------------------------------------

-- Private: it trusts its caller to give only circles the signed-in person is in.
-- The query of MOV-657, with every step kept inside one circle.
create function public.shared_movies_in_friend_circles(circle_ids uuid[])
returns table (circle_id uuid, movie_id bigint, member_ids uuid[], already_known boolean)
language sql
stable
set search_path = ''
as $$
  -- Someone in two of the circles is two members here, with two sets of lists.
  with people as (
    select members.id as member_id, members.circle_id, members.user_id, members.joined_at
    from public.friend_circle_members as members
    where members.circle_id = any (circle_ids)
  ),
  -- The lists that count, for the caller and their friends.
  counting as (
    select people.member_id, lists.id as watchlist_id
    from people
    join public.watchlists as lists
      on lists.owner_user_id = people.user_id and lists.kind = 'personal'
    union all
    select people.member_id, counted.watchlist_id
    from people
    join public.friend_circle_counted_lists as counted on counted.member_id = people.member_id
    join public.watchlist_memberships as memberships
      on memberships.id = counted.membership_id
      and memberships.watchlist_id = counted.watchlist_id
      and memberships.user_id = people.user_id
      and memberships.accepted_at is not null
  ),
  -- Movies on those lists that the person hasn't watched, once for each list.
  wanted as (
    select
      people.circle_id, people.member_id, people.user_id, people.joined_at,
      items.movie_id, items.watchlist_id
    from people
    join counting on counting.member_id = people.member_id
    join public.watchlist_items as items on items.watchlist_id = counting.watchlist_id
    where not exists (
      select 1
      from public.watched_movies as watched
      where watched.user_id = people.user_id
        and watched.movie_id = items.movie_id
    )
  ),
  -- Each friend once for each movie. Two people only ever have the same list here
  -- if both count it: a personal list has one owner.
  shared as (
    select
      mine.circle_id,
      mine.movie_id,
      friends.member_id,
      friends.joined_at,
      bool_or(friends.watchlist_id = mine.watchlist_id) as through_same_list
    from wanted as mine
    join wanted as friends
      on friends.circle_id = mine.circle_id
      and friends.movie_id = mine.movie_id
      and friends.user_id <> mine.user_id
    where mine.user_id = (select auth.uid())
    group by mine.circle_id, mine.movie_id, friends.member_id, friends.joined_at
  )
  select
    shared.circle_id,
    shared.movie_id,
    array_agg(shared.member_id order by shared.joined_at, shared.member_id),
    bool_and(shared.through_same_list)
  from shared
  group by shared.circle_id, shared.movie_id;
$$;

create function public.all_friend_circles_shared_movies()
returns table (circle_id uuid, movie_id bigint, member_ids uuid[], already_known boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select movies.circle_id, movies.movie_id, movies.member_ids, movies.already_known
  from public.shared_movies_in_friend_circles(
    array(select public.current_friend_circle_ids())
  ) as movies;
$$;

comment on function public.all_friend_circles_shared_movies() is
  'What friend_circle_shared_movies() gives, for every circle of the signed-in person: one row for each circle and movie, worked out inside that circle.';

create or replace function public.friend_circle_shared_movies()
returns table (movie_id bigint, member_ids uuid[], already_known boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select movies.movie_id, movies.member_ids, movies.already_known
  from public.shared_movies_in_friend_circles(
    array[public.current_friend_circle_id()]
  ) as movies;
$$;

comment on function public.friend_circle_shared_movies() is
  'Each movie the signed-in person wants to see that others in their first circle want to see too, with those members. already_known: with every one of them, the person counts a shared list that has the movie. Another person''s interest can be read only here and in all_friend_circles_shared_movies().';

-- ---------------------------------------------------------------------------
-- 5. Starting a plan. Only the choice of the circle changes: it comes from the
--    people asked, because a member id belongs to one circle.
-- ---------------------------------------------------------------------------

create or replace function public.start_friend_plan(
  new_plan_id uuid,
  target_movie_id bigint,
  asked_member_ids uuid[],
  new_times jsonb
)
returns uuid[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_user_id uuid := public.require_friend_circle_actor();
  own_circle_id uuid;
  actor_member_id uuid;
  wanted_member_ids uuid[];
  found_member_ids uuid[];
begin
  if new_plan_id is null or not exists (
    select 1 from public.movies as movies where movies.id = target_movie_id
  ) then
    raise exception 'Invalid plan or movie.' using errcode = '22023';
  end if;

  -- One of the caller's circles, or null if they are in none:
  --
  -- * The plan's, if this is the same request again. The people asked may have left.
  -- * That of someone asked. If the others aren't all in it, they are refused below.
  -- * Any, if nobody asked is in a circle of theirs. That too is refused below.
  --
  -- One statement, so that all three are read at the same moment: someone asked
  -- can't be gone already while the plan they were asked to isn't there yet.
  own_circle_id := coalesce(
    (
      select plans.circle_id
      from public.friend_plans as plans
      join public.friend_circle_members as mine on mine.circle_id = plans.circle_id
      where plans.id = new_plan_id
        and mine.user_id = actor_user_id
    ),
    (
      select mine.circle_id
      from public.friend_circle_members as mine
      join public.friend_circle_members as asked on asked.circle_id = mine.circle_id
      where mine.user_id = actor_user_id
        and asked.id = any (asked_member_ids)
      order by mine.joined_at, mine.id
      limit 1
    ),
    public.current_friend_circle_id()
  );

  -- Waits for anyone leaving, joining, or being removed, and holds them off.
  perform 1
  from public.friend_circles as circles
  where circles.id = own_circle_id
  for key share;

  -- Read under the lock, and hold it: these are the people the rows below refer to.
  select members.id
  into actor_member_id
  from public.friend_circle_members as members
  where members.user_id = actor_user_id
    and members.circle_id = own_circle_id
  for key share nowait;

  if not found then
    raise exception 'Movie plan access denied.' using errcode = '42501';
  end if;

  insert into public.friend_plans (id, circle_id, movie_id, started_by)
  values (new_plan_id, own_circle_id, target_movie_id, actor_member_id)
  on conflict (id) do nothing;

  -- The same request again, because its answer got lost. The people stay as they
  -- are, and the times are already there.
  if not found then
    if not exists (
      select 1
      from public.friend_plans as plans
      where plans.id = new_plan_id
        and plans.started_by = actor_member_id
        and plans.movie_id = target_movie_id
    ) then
      raise exception 'Movie plan access denied.' using errcode = '42501';
    end if;

    perform public.lock_friend_plan(new_plan_id, true);
    return public.insert_friend_plan_times(new_plan_id, new_times);
  end if;

  select array_agg(distinct asked.member_id)
  into wanted_member_ids
  from unnest(asked_member_ids) as asked (member_id)
  where asked.member_id is distinct from actor_member_id;

  select array_agg(locked.id)
  into found_member_ids
  from (
    select members.id
    from public.friend_circle_members as members
    where members.id = any (wanted_member_ids)
      and members.circle_id = own_circle_id
    for key share nowait
  ) as locked;

  -- The same answer for nobody, someone elsewhere, people from two circles, and
  -- someone who doesn't exist.
  if wanted_member_ids is null
    or cardinality(wanted_member_ids) is distinct from cardinality(found_member_ids) then
    raise exception 'Ask one or more people in your friends circle.' using errcode = '22023';
  end if;

  insert into public.friend_plan_people (plan_id, member_id)
  select new_plan_id, people.member_id
  from unnest(wanted_member_ids || actor_member_id) as people (member_id);

  return public.insert_friend_plan_times(new_plan_id, new_times);
end;
$$;

comment on function public.start_friend_plan(uuid, bigint, uuid[], jsonb) is
  'Starts a plan with the signed-in person and the members they ask, who must all be in one circle of theirs, and returns the ids of its times in the order given. Repeating the request makes no second plan and returns the same ids.';

-- ---------------------------------------------------------------------------
-- 6. Who may call what. Hosted projects can grant new functions to every API
--    role by default, so name them all, also those replaced above.
-- ---------------------------------------------------------------------------

revoke all on function
  public.current_friend_circle_ids(),
  public.current_friend_circle_id(),
  public.lock_named_friend_circle_in_charge(uuid),
  public.rotate_named_friend_circle_invite_link(uuid, text),
  public.rotate_friend_circle_invite_link(text),
  public.remove_named_friend_circle_member(uuid, uuid),
  public.remove_friend_circle_member(uuid),
  public.delete_own_friend_circle_member(uuid),
  public.leave_named_friend_circle(uuid),
  public.leave_friend_circle(),
  public.set_named_friend_circle_list_counts(uuid, uuid, boolean),
  public.set_friend_circle_list_counts(uuid, boolean),
  public.own_friend_circle_counted_list_ids(uuid),
  public.named_friend_circle_counted_list_ids(uuid),
  public.current_friend_circle_counted_list_ids(),
  public.shared_movies_in_friend_circles(uuid[]),
  public.all_friend_circles_shared_movies(),
  public.friend_circle_shared_movies(),
  public.start_friend_plan(uuid, bigint, uuid[], jsonb)
from public, anon, authenticated, service_role;

grant execute on function
  public.current_friend_circle_ids(),
  public.current_friend_circle_id(),
  public.rotate_named_friend_circle_invite_link(uuid, text),
  public.rotate_friend_circle_invite_link(text),
  public.remove_named_friend_circle_member(uuid, uuid),
  public.remove_friend_circle_member(uuid),
  public.leave_named_friend_circle(uuid),
  public.leave_friend_circle(),
  public.set_named_friend_circle_list_counts(uuid, uuid, boolean),
  public.set_friend_circle_list_counts(uuid, boolean),
  public.named_friend_circle_counted_list_ids(uuid),
  public.current_friend_circle_counted_list_ids(),
  public.all_friend_circles_shared_movies(),
  public.friend_circle_shared_movies(),
  public.start_friend_plan(uuid, bigint, uuid[], jsonb)
to authenticated;
