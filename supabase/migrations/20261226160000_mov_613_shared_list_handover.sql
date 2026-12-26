-- MOV-613: when an account is deleted, pass each shared list it owns to another
-- member instead of deleting it.
--
-- The new owner is the accepted member with the earliest accepted_at, ties
-- broken by membership id. The warning people see before they delete their
-- account names that member (MOV-610), so both must use the same rule. A shared
-- list with no other accepted member, and the personal list, are still deleted
-- by the foreign keys' cascade. So are the departing person's invite links.
--
-- Why an AFTER DELETE trigger on auth.users, and why its name matters:
--
-- * It runs inside the statement that deletes the account, however that is
--   done. If the handover fails, the account and everything in it remain.
-- * The account's row is already gone when it runs. That is the evidence the
--   existing guards use to recognise an account deletion, and no caller can fake
--   it: while an owner's account exists, owner_user_id stays immutable. A BEFORE
--   trigger runs while the row is still there, so it would need a flag that
--   other code could also set.
-- * The cascades are AFTER triggers too, named "RI_ConstraintTrigger_a_<oid>".
--   Postgres fires triggers for the same event in byte order of their names, so
--   this one must sort before "RI_" or the lists would be gone already. An upper
--   case "H" does; lower case letters and "_" do not. Section 3 checks it.

-- ---------------------------------------------------------------------------
-- 1. Let the owner change only during an account deletion, and only to an
--    accepted member. Everything else in this function is unchanged.
--
--    The membership guard needs no change: once the list has its new owner, the
--    departing person's membership is no longer the owner's.
-- ---------------------------------------------------------------------------

create or replace function public.enforce_watchlist_update_invariants()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  actor_user_id uuid := auth.uid();
begin
  if new.id is distinct from old.id then
    raise exception 'watchlists.id is immutable'
      using errcode = 'check_violation';
  end if;

  if new.owner_user_id is distinct from old.owner_user_id
    and (
      old.kind <> 'shared'
      or exists (select 1 from auth.users where id = old.owner_user_id)
      or not exists (
        select 1
        from public.watchlist_memberships
        where watchlist_id = old.id
          and user_id = new.owner_user_id
          and accepted_at is not null
      )
    )
  then
    raise exception 'watchlists.owner_user_id is immutable after creation'
      using errcode = 'check_violation';
  end if;

  if new.kind is distinct from old.kind then
    raise exception 'watchlists.kind is immutable after creation'
      using errcode = 'check_violation';
  end if;

  new.created_at := old.created_at;

  -- An accepted editor reaches this trigger through the shared-watchlist rename
  -- policy. Comparing whole rows rather than a column allowlist means a column
  -- added later is refused until it is deliberately opened up.
  if actor_user_id is not null and actor_user_id is distinct from old.owner_user_id then
    if old.kind <> 'shared' then
      raise exception 'only the owner may update a personal watchlist'
        using errcode = 'insufficient_privilege';
    end if;

    if (to_jsonb(new) - 'name'::text - 'updated_at'::text)
       is distinct from (to_jsonb(old) - 'name'::text - 'updated_at'::text) then
      raise exception 'an accepted editor may update only the shared watchlist name'
        using errcode = 'insufficient_privilege';
    end if;
  end if;

  new.updated_at := timezone('utc', now());

  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. The handover.
-- ---------------------------------------------------------------------------

create function public.hand_over_shared_watchlists()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  owned_watchlist_id uuid;
  next_owner_membership_id uuid;
  next_owner_user_id uuid;
begin
  -- Lock the list first, as rotate_watchlist_invite_link and
  -- accept_watchlist_invite do. Someone joining either commits before this and
  -- can be chosen, or waits and then finds the invite link gone.
  for owned_watchlist_id in
    select lists.id
    from public.watchlists as lists
    where lists.owner_user_id = old.id
      and lists.kind = 'shared'
    order by lists.id
    for update
  loop
    loop
      -- Lock the member's account before their membership, the order their own
      -- account deletion uses. If that is in progress this waits for it, and
      -- then moves on to the next member.
      select memberships.id, memberships.user_id
      into next_owner_membership_id, next_owner_user_id
      from public.watchlist_memberships as memberships
      join auth.users as accounts on accounts.id = memberships.user_id
      where memberships.watchlist_id = owned_watchlist_id
        and memberships.user_id <> old.id
        and memberships.accepted_at is not null
      order by memberships.accepted_at, memberships.id
      limit 1
      for key share of accounts;

      -- Nobody to pass it to: the cascade deletes the list.
      exit when not found;

      -- Leaving does not lock the list, so check that they are still on it.
      perform 1
      from public.watchlist_memberships as memberships
      where memberships.id = next_owner_membership_id
        and memberships.accepted_at is not null
      for update;

      continue when not found;

      -- ensure_owner_membership_for_watchlist makes their membership the
      -- owner's, keeping its accepted_at.
      update public.watchlists
      set owner_user_id = next_owner_user_id
      where id = owned_watchlist_id;

      -- Remove the departing membership here rather than leave it to the
      -- cascade: it still says 'owner', which the membership guard would refuse
      -- if invited_by_user_id were set to null first.
      delete from public.watchlist_memberships
      where watchlist_id = owned_watchlist_id
        and user_id = old.id;

      exit;
    end loop;
  end loop;

  return null;
end;
$$;

revoke all on function public.hand_over_shared_watchlists()
  from public, anon, authenticated, service_role;

comment on function public.hand_over_shared_watchlists() is
  'Runs when an account is deleted, before the foreign keys cascade. Passes each shared list the account owned to its earliest accepted member.';

create trigger "Hand_over_shared_watchlists"
after delete on auth.users
for each row
execute function public.hand_over_shared_watchlists();

-- ---------------------------------------------------------------------------
-- 3. Refuse to install a handover that would run after the cascades.
-- ---------------------------------------------------------------------------

do $$
begin
  if exists (
    select 1
    from pg_catalog.pg_trigger
    where tgrelid = 'auth.users'::regclass
      and tgconstraint <> 0
      and tgname <= 'Hand_over_shared_watchlists'::name
  ) then
    raise exception 'Hand_over_shared_watchlists must fire before the foreign key triggers on auth.users';
  end if;
end;
$$;

comment on column public.watchlists.owner_user_id is
  'The list''s owner. Immutable, except that deleting the owner''s account passes a shared list to its earliest accepted member.';
comment on table public.watchlists is
  'First-class watchlists. kind is immutable, owner_user_id changes only when a shared list''s owner deletes their account, personal watchlists are undeletable while their owner exists, and accepted editors may change only a shared watchlist name.';
