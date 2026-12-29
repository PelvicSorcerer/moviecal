-- MOV-728: let each person on a shared list keep an order of their own, and work out
-- everyone's order from those (MOV-705).
--
-- This only adds. The list order (MOV-706) doesn't change, and nobody has an own order yet.
--
-- Rules the database holds, whoever calls it:
--
-- * A person reads and changes only their own places. The server can't read the table.
--   Everyone's order comes as movies and two counts, never as places or people.
-- * No row means "not placed yet". Placing one movie never places another.
-- * A place goes with the person's place on the list and with the movie on it, however
--   either goes: by the foreign keys, or by section 2 when a row becomes someone or
--   something else.
-- * A list the person isn't on, a personal list, and one that doesn't exist get the same
--   refusal, before any lock.
--
-- Locks. A change waits only for the list and then the person's membership. Rows it takes
-- after that with NOWAIT: if a movie is being removed at that very moment it fails with
-- 55P03, changes nothing, and can be tried again. So it can't deadlock with removing
-- movies, leaving, or deleting a list or an account, and none of those fails because of it.

-- ---------------------------------------------------------------------------
-- 1. The table. A signed-in client can only read its own rows.
-- ---------------------------------------------------------------------------

create table public.watchlist_own_places (
  item_id uuid not null
    references public.watchlist_items (id) on delete cascade on update cascade,
  user_id uuid not null,
  watchlist_id uuid not null,
  position integer not null,
  placed_at timestamptz not null,
  placed_roughly boolean not null default false,
  primary key (item_id, user_id),
  foreign key (watchlist_id, user_id)
    references public.watchlist_memberships (watchlist_id, user_id) on delete cascade,
  -- Deferrable, so that it is checked after a statement that shifts several movies and
  -- not in the middle of it.
  unique (watchlist_id, user_id, position) deferrable initially immediate
);

comment on table public.watchlist_own_places is
  'PRIVATE. Each person''s own order of a shared list, one row per movie they placed. Never return or log another person''s.';
comment on column public.watchlist_own_places.position is
  'Lowest first. There can be gaps.';
comment on column public.watchlist_own_places.placed_at is
  'When the person last placed this movie, also in the same spot. Being shifted by another movie''s move doesn''t count.';
comment on column public.watchlist_own_places.placed_roughly is
  'Whether the last placement was a close call, to be checked again first.';

alter table public.watchlist_own_places enable row level security;

create policy "people can view their own places"
  on public.watchlist_own_places
  for select
  to authenticated
  using (
    user_id = (select auth.uid())
    and public.is_active_watchlist_member(watchlist_id, (select auth.uid()))
  );

-- Hosted projects can grant new tables to every API role by default, so start from nothing.
revoke all on table public.watchlist_own_places from public, anon, authenticated, service_role;
grant select on table public.watchlist_own_places to authenticated;

-- ---------------------------------------------------------------------------
-- 2. A list's owner can hand a membership to another account or list, and an editor can
--    turn a row of the list into another movie's. No place may go along.
-- ---------------------------------------------------------------------------

create function public.remove_own_places_of_changed_membership()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.watchlist_own_places as places
  where places.watchlist_id = old.watchlist_id and places.user_id = old.user_id;
  return new;
end;
$$;

create trigger remove_own_places_of_changed_membership
before update on public.watchlist_memberships
for each row
when (old.watchlist_id is distinct from new.watchlist_id or old.user_id is distinct from new.user_id)
execute function public.remove_own_places_of_changed_membership();

create function public.unplace_changed_watchlist_item_for_people()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.watchlist_own_places as places where places.item_id = old.id;
  return new;
end;
$$;

-- Triggers run in the order of their names: this one after
-- sync_watchlist_item_ownership, which can fill in the list.
create trigger unplace_changed_watchlist_item_for_people
before update on public.watchlist_items
for each row
when (old.watchlist_id is distinct from new.watchlist_id or old.movie_id is distinct from new.movie_id)
execute function public.unplace_changed_watchlist_item_for_people();

-- ---------------------------------------------------------------------------
-- 3. Changing your own order.
-- ---------------------------------------------------------------------------

create function public.lock_own_list_order(target_watchlist_id uuid)
returns void
language plpgsql
set search_path = ''
as $$
begin
  -- Before the locks, so that an outsider neither waits nor learns anything from the time.
  perform public.own_shared_list_membership_id(target_watchlist_id);

  -- SHARE lets other people change their own orders and add movies, but not the list
  -- order, which would hold the rows of movies that are taken with NOWAIT below.
  perform 1 from public.watchlists as lists where lists.id = target_watchlist_id for share;
  -- One change at a time to this person's order.
  perform 1
  from public.watchlist_memberships as memberships
  where memberships.watchlist_id = target_watchlist_id and memberships.user_id = (select auth.uid())
  for no key update;

  -- Again under the locks: a change that committed during the wait is visible.
  perform public.own_shared_list_membership_id(target_watchlist_id);

  perform 1
  from public.watchlist_own_places as places
  where places.watchlist_id = target_watchlist_id and places.user_id = (select auth.uid())
  for update nowait;
end;
$$;

-- after_item_id has no default: a call that lost it must fail, not move the movie to the top.
create function public.place_own_watchlist_item(
  target_watchlist_id uuid,
  target_item_id uuid,
  after_item_id uuid,
  roughly boolean default false
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_user_id uuid := auth.uid();
  after_position integer := 0;
begin
  perform public.lock_own_list_order(target_watchlist_id);

  if after_item_id = target_item_id then
    raise exception 'A movie can''t go after itself.' using errcode = '22023';
  end if;

  perform 1
  from public.watchlist_items as items
  where items.watchlist_id = target_watchlist_id and items.id = target_item_id
  for key share nowait;

  if not found then
    raise exception 'That movie is not on the list.' using errcode = 'MC011';
  end if;

  if after_item_id is not null then
    select places.position
    into after_position
    from public.watchlist_own_places as places
    where places.watchlist_id = target_watchlist_id
      and places.user_id = actor_user_id
      and places.item_id = after_item_id;

    if not found then
      raise exception 'The movie to go after has no place in your order.' using errcode = 'MC012';
    end if;
  end if;

  delete from public.watchlist_own_places as places
  where places.user_id = actor_user_id and places.item_id = target_item_id;

  update public.watchlist_own_places as places
  set position = places.position + 1
  where places.watchlist_id = target_watchlist_id
    and places.user_id = actor_user_id
    and places.position > after_position;

  insert into public.watchlist_own_places
    (item_id, user_id, watchlist_id, position, placed_at, placed_roughly)
  values (
    target_item_id, actor_user_id, target_watchlist_id, after_position + 1,
    clock_timestamp(), coalesce(roughly, false)
  );
end;
$$;

comment on function public.place_own_watchlist_item(uuid, uuid, uuid, boolean) is
  'Puts one movie right after another placed one in the signed-in person''s own order, or first when after_item_id is null. 42501 not allowed, MC011 the movie isn''t on the list, MC012 the one to go after is gone or not placed, 22023 after itself, 55P03 try again.';

create function public.place_own_watchlist_items_last(target_watchlist_id uuid, target_item_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_user_id uuid := auth.uid();
  last_position integer;
  now_placed timestamptz;
  placed_count integer;
begin
  perform public.lock_own_list_order(target_watchlist_id);

  if target_item_ids is null then
    raise exception 'Say which movies to place.' using errcode = '22023';
  end if;

  perform 1
  from public.watchlist_items as items
  where items.watchlist_id = target_watchlist_id and items.id = any (target_item_ids)
  for key share nowait;

  select coalesce(max(places.position), 0)
  into last_position
  from public.watchlist_own_places as places
  where places.watchlist_id = target_watchlist_id and places.user_id = actor_user_id;
  now_placed := clock_timestamp();

  insert into public.watchlist_own_places (item_id, user_id, watchlist_id, position, placed_at)
  select asked.item_id, actor_user_id, target_watchlist_id,
    last_position + row_number() over (order by min(asked.turn)), now_placed
  from unnest(target_item_ids) with ordinality as asked (item_id, turn)
  join public.watchlist_items as items
    on items.id = asked.item_id and items.watchlist_id = target_watchlist_id
  where not exists (
    select 1
    from public.watchlist_own_places as places
    where places.user_id = actor_user_id and places.item_id = asked.item_id
  )
  group by asked.item_id;

  get diagnostics placed_count = row_count;
  return placed_count;
end;
$$;

comment on function public.place_own_watchlist_items_last(uuid, uuid[]) is
  'Places movies after the last one in the signed-in person''s own order, in the order given, and returns how many. Skips ids that aren''t on the list, repeats, and movies that have a place. 42501 not allowed, 22023 no array, 55P03 try again.';

create function public.unplace_own_watchlist_item(target_watchlist_id uuid, target_item_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.lock_own_list_order(target_watchlist_id);

  delete from public.watchlist_own_places as places
  where places.watchlist_id = target_watchlist_id
    and places.user_id = (select auth.uid())
    and places.item_id = target_item_id;

  if not found and not exists (
    select 1
    from public.watchlist_items as items
    where items.watchlist_id = target_watchlist_id and items.id = target_item_id
  ) then
    raise exception 'That movie is not on the list.' using errcode = 'MC011';
  end if;
end;
$$;

comment on function public.unplace_own_watchlist_item(uuid, uuid) is
  'Puts one movie back to not placed in the signed-in person''s own order. Repeating it changes nothing. 42501 not allowed, MC011 the movie isn''t on the list, 55P03 try again.';

create function public.clear_own_list_order(target_watchlist_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.lock_own_list_order(target_watchlist_id);

  delete from public.watchlist_own_places as places
  where places.watchlist_id = target_watchlist_id and places.user_id = (select auth.uid());
end;
$$;

comment on function public.clear_own_list_order(uuid) is
  'Removes the signed-in person''s own order of the list. Repeating it changes nothing. 42501 not allowed, 55P03 try again.';

-- ---------------------------------------------------------------------------
-- 4. Everyone's order.
-- ---------------------------------------------------------------------------

create function public.read_everyones_list_order(target_watchlist_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  people_count integer;
  order_count integer;
  someone_paused boolean;
begin
  perform public.own_shared_list_membership_id(target_watchlist_id);

  -- STABLE, so every query here sees the same moment.
  select
    count(*) filter (where memberships.accepted_at is not null),
    count(*) filter (where memberships.accepted_at is not null and has_order),
    coalesce(bool_or(memberships.accepted_at is null and has_order), false)
  into people_count, order_count, someone_paused
  from public.watchlist_memberships as memberships
  cross join lateral (
    select exists (
      select 1
      from public.watchlist_own_places as places
      where places.watchlist_id = memberships.watchlist_id and places.user_id = memberships.user_id
    ) as has_order
  ) as orders
  where memberships.watchlist_id = target_watchlist_id;

  -- A list's owner can unaccept someone and accept them again. That must not show the
  -- order without that person, which would give theirs away.
  if order_count < 2 or someone_paused then
    return null;
  end if;

  return (
    with ranked as (
      -- Counted from 1 for each person, because positions have gaps.
      select places.user_id, places.item_id,
        row_number() over (partition by places.user_id order by places.position) as place
      from public.watchlist_own_places as places
      where places.watchlist_id = target_watchlist_id
    ),
    orders as (
      select ranked.user_id, count(*) + 1 as below_last
      from ranked
      group by ranked.user_id
    ),
    -- Every movie has a place from each of the same people, so the lowest sum is the
    -- lowest average.
    scored as (
      select items.id, items.added_at,
        count(ranked.place) > 0 as is_placed,
        sum(coalesce(ranked.place, orders.below_last)) as total,
        max(coalesce(ranked.place, orders.below_last)) as worst
      from public.watchlist_items as items
      cross join orders
      left join ranked on ranked.user_id = orders.user_id and ranked.item_id = items.id
      where items.watchlist_id = target_watchlist_id
      group by items.id
    )
    select jsonb_build_object(
      'item_ids', coalesce(
        jsonb_agg(scored.id order by scored.total, scored.worst, scored.added_at, scored.id)
          filter (where scored.is_placed), '[]'),
      'not_placed_item_ids', coalesce(
        jsonb_agg(scored.id order by scored.added_at, scored.id)
          filter (where not scored.is_placed), '[]'),
      'order_count', order_count,
      'people_count', people_count
    )
    from scored
  );
end;
$$;

comment on function public.read_everyones_list_order(uuid) is
  'Everyone''s order of a shared list, worked out from people''s own orders, or null with fewer than two of them. Only the movies in order, the ones nobody placed, and two counts. 42501 not allowed.';

-- ---------------------------------------------------------------------------
-- 5. Who may call what. As with the table, start from nothing.
-- ---------------------------------------------------------------------------

revoke all on function
  public.remove_own_places_of_changed_membership(),
  public.unplace_changed_watchlist_item_for_people(),
  public.lock_own_list_order(uuid),
  public.place_own_watchlist_item(uuid, uuid, uuid, boolean),
  public.place_own_watchlist_items_last(uuid, uuid[]),
  public.unplace_own_watchlist_item(uuid, uuid),
  public.clear_own_list_order(uuid),
  public.read_everyones_list_order(uuid)
from public, anon, authenticated, service_role;

grant execute on function
  public.place_own_watchlist_item(uuid, uuid, uuid, boolean),
  public.place_own_watchlist_items_last(uuid, uuid[]),
  public.unplace_own_watchlist_item(uuid, uuid),
  public.clear_own_list_order(uuid),
  public.read_everyones_list_order(uuid)
to authenticated;
