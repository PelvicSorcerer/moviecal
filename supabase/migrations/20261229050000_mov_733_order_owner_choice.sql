-- MOV-733: let a shared list's owner decide who can change the list order: everyone who
-- can edit the list, or only the owner (MOV-705).
--
-- This adds one column and one function, and changes the body of can_change_list_order().
-- Every list starts with everyone, so nobody's rights change until an owner chooses.
--
-- * Every function that changes the list order asks can_change_list_order(), and clients
--   have no other way to write a place (MOV-706). So the choice covers them all.
-- * The choice is about the list order alone. People's own orders don't ask for it, and
--   adding and removing movies stays as it was.
-- * Clients can update only the name of a list (MOV-330). This grants nothing more on the
--   table; the function in section 3 is the way to change the choice.

-- ---------------------------------------------------------------------------
-- 1. The choice. It belongs to the list, so it stays when the list gets a new owner.
-- ---------------------------------------------------------------------------

alter table public.watchlists
  add column only_owner_orders boolean not null default false,
  add constraint watchlists_only_owner_orders_check check (kind = 'shared' or not only_owner_orders);

comment on column public.watchlists.only_owner_orders is
  'Whether only the owner can change the list order. False: everyone who can edit the list can. Always false on a personal list.';

-- ---------------------------------------------------------------------------
-- 2. The rule follows it. Replacing the function keeps who may call it.
-- ---------------------------------------------------------------------------

create or replace function public.can_change_list_order(target_watchlist_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.can_edit_watchlist(target_watchlist_id, (select auth.uid()))
    and exists (
      select 1
      from public.watchlists as lists
      where lists.id = target_watchlist_id
        and (not lists.only_owner_orders or lists.owner_user_id = (select auth.uid()))
    );
$$;

-- ---------------------------------------------------------------------------
-- 3. Changing it.
-- ---------------------------------------------------------------------------

create function public.set_only_owner_orders(target_watchlist_id uuid, only_owner boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  list_kind text;
begin
  -- The same lock as a change to the order, so that one waits for the other. Only the
  -- owner's own list matches, so nobody else waits.
  select lists.kind
  into list_kind
  from public.watchlists as lists
  where lists.id = target_watchlist_id and lists.owner_user_id = (select auth.uid())
  for no key update;

  if not found then
    raise exception 'List access denied.' using errcode = '42501';
  end if;

  if list_kind <> 'shared' or only_owner is null then
    raise exception 'Only a shared list has this choice, and it is true or false.' using errcode = '22023';
  end if;

  update public.watchlists as lists
  set only_owner_orders = only_owner
  where lists.id = target_watchlist_id and lists.only_owner_orders <> only_owner;
end;
$$;

comment on function public.set_only_owner_orders(uuid, boolean) is
  'Sets whether only the owner can change a shared list''s order. For the owner alone. Repeating it changes nothing, and the order itself never changes. 42501 not the owner, 22023 a personal list or null.';

-- ---------------------------------------------------------------------------
-- 4. Who may call it. Hosted projects can grant new functions to every API role by
--    default, so name them all.
-- ---------------------------------------------------------------------------

revoke all on function public.set_only_owner_orders(uuid, boolean)
from public, anon, authenticated, service_role;

grant execute on function public.set_only_owner_orders(uuid, boolean) to authenticated;
