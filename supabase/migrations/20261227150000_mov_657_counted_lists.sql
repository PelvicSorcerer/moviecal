-- MOV-657: let each person in a friends circle (MOV-636) choose which of their
-- shared lists count as movies they want to see.
--
-- No existing table or row changes. The one existing function that decides who
-- wants to see what, friend_circle_shared_movies(), is replaced in section 3.
--
-- Rules the database holds, whoever calls it:
--
-- * The personal list always counts. A shared list counts only for the people who
--   turned it on for themselves, and only while they are accepted members of it.
-- * A choice belongs to one place in a circle and one membership of a list. When
--   either goes, however it goes, the foreign keys delete the choice. No trigger
--   is involved.
-- * Nobody can read another person's choices, or be told that a list counts.

-- ---------------------------------------------------------------------------
-- 1. The table. No signed-in client can touch it directly.
-- ---------------------------------------------------------------------------

create table public.friend_circle_counted_lists (
  member_id uuid not null references public.friend_circle_members (id) on delete cascade,
  -- ON UPDATE CASCADE, because a list's owner may update its memberships. Without
  -- it, a refused change of id would tell the owner that this person counts the list.
  membership_id uuid not null
    references public.watchlist_memberships (id) on delete cascade on update cascade,
  watchlist_id uuid not null,
  primary key (member_id, membership_id)
);

comment on table public.friend_circle_counted_lists is
  'The shared lists each person in a friends circle counts as movies they want to see. No row means off. No signed-in client can read this table.';
comment on column public.friend_circle_counted_lists.watchlist_id is
  'The list that was chosen. A list''s owner can point a membership at another list of theirs; the choice then stops counting, because it was made for this one.';

create index friend_circle_counted_lists_membership_id_idx
  on public.friend_circle_counted_lists (membership_id);

alter table public.friend_circle_counted_lists enable row level security;

-- Hosted projects can grant new tables to every API role by default, so start
-- from nothing.
revoke all on table public.friend_circle_counted_lists from public, anon, authenticated;
grant select, insert, update, delete on table public.friend_circle_counted_lists to service_role;

-- ---------------------------------------------------------------------------
-- 2. Choosing, and reading your own choices.
-- ---------------------------------------------------------------------------

-- Locks. Leaving a circle locks the circle, then the member, then their choices.
-- Deleting an account reaches the same rows in another order. So this waits for
-- the circle only, and takes the member and the membership with NOWAIT: if either
-- is going at that very moment it fails with 55P03, changes nothing, and can be
-- tried again. Holding both means that neither can go before this commits, so no
-- choice is left behind. After that it can only wait for the same person's other
-- call about the same list, which by then waits for nothing.
create function public.set_friend_circle_list_counts(target_watchlist_id uuid, counts boolean)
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
  where members.user_id = actor_user_id;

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

  -- The same answer for no circle, a personal list, a list they aren't on, and
  -- one that doesn't exist.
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

comment on function public.set_friend_circle_list_counts(uuid, boolean) is
  'Turns one shared list on or off for the signed-in person. Repeating it changes nothing. 42501 unless they are in a circle and an accepted member of that shared list.';

create function public.current_friend_circle_counted_list_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  -- The same conditions as in friend_circle_shared_movies().
  select counted.watchlist_id
  from public.friend_circle_members as members
  join public.friend_circle_counted_lists as counted on counted.member_id = members.id
  join public.watchlist_memberships as memberships
    on memberships.id = counted.membership_id
    and memberships.watchlist_id = counted.watchlist_id
    and memberships.user_id = members.user_id
    and memberships.accepted_at is not null
  where members.user_id = (select auth.uid());
$$;

comment on function public.current_friend_circle_counted_list_ids() is
  'The shared lists the signed-in person counts. The personal list always counts and is not in it.';

-- ---------------------------------------------------------------------------
-- 3. Shared movies, now with the chosen lists. Replacing a function in place
--    can't add a column, so drop it first. The migration is one transaction, so
--    no caller finds it missing, and callers that read movie_id and member_ids by
--    name are not affected.
-- ---------------------------------------------------------------------------

drop function public.friend_circle_shared_movies();

create function public.friend_circle_shared_movies()
returns table (movie_id bigint, member_ids uuid[], already_known boolean)
language sql
stable
security definer
set search_path = ''
as $$
  with people as (
    select members.id as member_id, members.user_id, members.joined_at
    from public.friend_circle_members as members
    where members.circle_id = (select public.current_friend_circle_id())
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
    select people.member_id, people.user_id, people.joined_at, items.movie_id, items.watchlist_id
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
      mine.movie_id,
      friends.member_id,
      friends.joined_at,
      bool_or(friends.watchlist_id = mine.watchlist_id) as through_same_list
    from wanted as mine
    join wanted as friends
      on friends.movie_id = mine.movie_id and friends.user_id <> mine.user_id
    where mine.user_id = (select auth.uid())
    group by mine.movie_id, friends.member_id, friends.joined_at
  )
  select
    shared.movie_id,
    array_agg(shared.member_id order by shared.joined_at, shared.member_id),
    bool_and(shared.through_same_list)
  from shared
  group by shared.movie_id;
$$;

comment on function public.friend_circle_shared_movies() is
  'Each movie the signed-in person wants to see that others in their circle want to see too, with those members. already_known: with every one of them, the person counts a shared list that has the movie. The only way to read another person''s interest.';

-- ---------------------------------------------------------------------------
-- 4. Who may call what. Hosted projects can grant new functions to every API
--    role by default, so name them all.
-- ---------------------------------------------------------------------------

revoke all on function
  public.set_friend_circle_list_counts(uuid, boolean),
  public.current_friend_circle_counted_list_ids(),
  public.friend_circle_shared_movies()
from public, anon, authenticated, service_role;

grant execute on function
  public.set_friend_circle_list_counts(uuid, boolean),
  public.current_friend_circle_counted_list_ids(),
  public.friend_circle_shared_movies()
to authenticated;
