-- MOV-706: let a list have an order that people put it in (MOV-705).
--
-- This only adds. No existing row changes, so no list has an order yet.
--
-- Rules the database holds, whoever calls it:
--
-- * A movie has a place only once a person places it. Placing one never gives
--   another a place. A list is arranged while at least one of its movies has one.
-- * Places are compared, not shown: removing a movie leaves a gap.
-- * Signed-in clients change places only through the functions in section 4, which
--   all ask can_change_list_order().

-- ---------------------------------------------------------------------------
-- 1. The columns.
-- ---------------------------------------------------------------------------

alter table public.watchlist_items
  add column position integer,
  add column placed_at timestamptz,
  add column placed_roughly boolean not null default false,
  add constraint watchlist_items_place_check check (
    (position is null) = (placed_at is null)
    and (position is not null or not placed_roughly)
  ),
  -- Deferrable, so that it is checked after a statement that shifts several movies
  -- and not in the middle of it.
  add constraint watchlist_items_watchlist_id_position_key
    unique (watchlist_id, position) deferrable initially immediate;

comment on column public.watchlist_items.position is
  'The movie''s place in the list order, lowest first. Null: not placed yet. There can be gaps.';
comment on column public.watchlist_items.placed_at is
  'When someone last placed this movie, also in the same spot. Being shifted by another movie''s move doesn''t count.';
comment on column public.watchlist_items.placed_roughly is
  'Whether the last placement was a close call, to be checked again first.';

-- ---------------------------------------------------------------------------
-- 2. No direct writes to them by a signed-in client. A column privilege can't be
--    taken out of a table privilege, so grant the other columns by name. A column
--    added later is closed until it is granted too.
-- ---------------------------------------------------------------------------

revoke insert, update on table public.watchlist_items from authenticated;
grant insert (id, user_id, watchlist_id, movie_id, added_at),
  update (id, user_id, watchlist_id, movie_id, added_at)
  on table public.watchlist_items to authenticated;

-- An editor can still turn a row into another movie's, or move it to another list.
-- Its place must not go along, or that would be a way to set one.
create function public.unplace_changed_watchlist_item()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.position := null;
  new.placed_at := null;
  new.placed_roughly := false;
  return new;
end;
$$;

-- Triggers run in the order of their names: this one after
-- sync_watchlist_item_ownership, which can fill in the list.
create trigger unplace_changed_watchlist_item
before update on public.watchlist_items
for each row
when (old.watchlist_id is distinct from new.watchlist_id or old.movie_id is distinct from new.movie_id)
execute function public.unplace_changed_watchlist_item();

-- ---------------------------------------------------------------------------
-- 3. Who may change a list's order, and the lock.
-- ---------------------------------------------------------------------------

create function public.can_change_list_order(target_watchlist_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.can_edit_watchlist(target_watchlist_id, (select auth.uid()));
$$;

comment on function public.can_change_list_order(uuid) is
  'Whether the signed-in person can change the list''s order. The one place that decides it. False alike for a list they aren''t on and one that doesn''t exist.';

-- Refuses before it locks, so that an outsider neither waits nor learns anything
-- from the time it takes, and again under the lock, for a change made meanwhile.
-- NO KEY UPDATE lets movies be added at the same time.
create function public.lock_list_order(target_watchlist_id uuid)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if public.can_change_list_order(target_watchlist_id) then
    perform 1 from public.watchlists as lists where lists.id = target_watchlist_id for no key update;
    if public.can_change_list_order(target_watchlist_id) then
      return;
    end if;
  end if;
  raise exception 'List access denied.' using errcode = '42501';
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Changing the order.
-- ---------------------------------------------------------------------------

-- after_item_id has no default: a call that lost it must fail, not move the movie
-- to the top.
create function public.place_watchlist_item(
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
  item_found boolean;
  old_position integer;
  after_position integer := 0;
  new_position integer;
  now_placed timestamptz;
begin
  perform public.lock_list_order(target_watchlist_id);

  if after_item_id = target_item_id then
    raise exception 'A movie can''t go after itself.' using errcode = '22023';
  end if;

  -- Removing a movie doesn't lock the list. Hold both rows, so that neither can go
  -- before this commits; one that is going already is waited for and then missing.
  perform 1
  from public.watchlist_items as items
  where items.watchlist_id = target_watchlist_id
    and items.id in (target_item_id, after_item_id)
  order by items.id
  for no key update;

  select true, items.position
  into item_found, old_position
  from public.watchlist_items as items
  where items.watchlist_id = target_watchlist_id and items.id = target_item_id;

  if item_found is null then
    raise exception 'That movie is not on the list.' using errcode = 'MC011';
  end if;

  if after_item_id is not null then
    select items.position
    into after_position
    from public.watchlist_items as items
    where items.watchlist_id = target_watchlist_id and items.id = after_item_id;

    if after_position is null then
      raise exception 'The movie to go after has no place on the list.' using errcode = 'MC012';
    end if;
  end if;

  new_position := case
    -- Already there, perhaps with a gap between them.
    when old_position > after_position and not exists (
      select 1
      from public.watchlist_items as items
      where items.watchlist_id = target_watchlist_id
        and items.position > after_position
        and items.position < old_position
    ) then old_position
    -- Moving down: the movies it passes move up, and it takes the other's place.
    when old_position < after_position then after_position
    else after_position + 1
  end;
  now_placed := clock_timestamp();

  -- One statement moves the movie and shifts those it passes.
  update public.watchlist_items as items
  set
    position = case
      when items.id = target_item_id then new_position
      when old_position < after_position then items.position - 1
      else items.position + 1
    end,
    placed_at = case when items.id = target_item_id then now_placed else items.placed_at end,
    placed_roughly = case
      when items.id = target_item_id then coalesce(roughly, false)
      else items.placed_roughly
    end
  where items.watchlist_id = target_watchlist_id
    and (
      items.id = target_item_id
      or (old_position is null and items.position >= new_position)
      or (items.position >= new_position and items.position < old_position)
      or (items.position > old_position and items.position <= new_position)
    );
end;
$$;

comment on function public.place_watchlist_item(uuid, uuid, uuid, boolean) is
  'Puts one movie right after another placed one, or first when after_item_id is null. 42501 not allowed, MC011 the movie isn''t on the list, MC012 the one to go after is gone or not placed, 22023 after itself.';

create function public.place_watchlist_items_last(target_watchlist_id uuid, target_item_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  last_position integer;
  now_placed timestamptz;
  placed_count integer;
begin
  perform public.lock_list_order(target_watchlist_id);

  if target_item_ids is null then
    raise exception 'Say which movies to place.' using errcode = '22023';
  end if;

  select coalesce(max(items.position), 0)
  into last_position
  from public.watchlist_items as items
  where items.watchlist_id = target_watchlist_id;
  now_placed := clock_timestamp();

  with wanted as (
    select asked.item_id, row_number() over (order by min(asked.turn)) as turn
    from unnest(target_item_ids) with ordinality as asked (item_id, turn)
    join public.watchlist_items as items on items.id = asked.item_id
    where items.watchlist_id = target_watchlist_id and items.position is null
    group by asked.item_id
  )
  update public.watchlist_items as items
  set position = last_position + wanted.turn, placed_at = now_placed
  from wanted
  where items.id = wanted.item_id and items.watchlist_id = target_watchlist_id;

  get diagnostics placed_count = row_count;
  return placed_count;
end;
$$;

comment on function public.place_watchlist_items_last(uuid, uuid[]) is
  'Places movies after the last placed one, in the order given, and returns how many. Skips ids that aren''t on the list, repeats, and movies that have a place. 42501 not allowed, 22023 no array.';

create function public.unplace_watchlist_item(target_watchlist_id uuid, target_item_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.lock_list_order(target_watchlist_id);

  update public.watchlist_items as items
  set position = null, placed_at = null, placed_roughly = false
  where items.watchlist_id = target_watchlist_id and items.id = target_item_id;

  if not found then
    raise exception 'That movie is not on the list.' using errcode = 'MC011';
  end if;
end;
$$;

comment on function public.unplace_watchlist_item(uuid, uuid) is
  'Puts one movie back to not placed. Repeating it changes nothing. 42501 not allowed, MC011 the movie isn''t on the list.';

create function public.clear_list_order(target_watchlist_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.lock_list_order(target_watchlist_id);

  update public.watchlist_items as items
  set position = null, placed_at = null, placed_roughly = false
  where items.watchlist_id = target_watchlist_id and items.position is not null;
end;
$$;

comment on function public.clear_list_order(uuid) is
  'Puts every movie on the list back to not placed, for everyone. Repeating it changes nothing. 42501 not allowed.';

-- ---------------------------------------------------------------------------
-- 5. Who may call what. Hosted projects can grant new functions to every API
--    role by default, so name them all.
-- ---------------------------------------------------------------------------

revoke all on function
  public.unplace_changed_watchlist_item(),
  public.can_change_list_order(uuid),
  public.lock_list_order(uuid),
  public.place_watchlist_item(uuid, uuid, uuid, boolean),
  public.place_watchlist_items_last(uuid, uuid[]),
  public.unplace_watchlist_item(uuid, uuid),
  public.clear_list_order(uuid)
from public, anon, authenticated, service_role;

grant execute on function
  public.can_change_list_order(uuid),
  public.place_watchlist_item(uuid, uuid, uuid, boolean),
  public.place_watchlist_items_last(uuid, uuid[]),
  public.unplace_watchlist_item(uuid, uuid),
  public.clear_list_order(uuid)
to authenticated;
