-- MOV-332: Accept a shared-watchlist invite in one transaction.
--
-- Acceptance used to read the link, check it in application code, and then
-- write the membership in separate requests. A revoke or rotation that
-- committed between the check and the write still added a member. This RPC
-- rechecks the link under the same parent-row lock that
-- rotate_watchlist_invite_link takes, so acceptance and revocation are
-- serialized: whichever commits first wins, and a revoked, rotated, or expired
-- link can never add a member.
--
-- The actor is the JWT subject. acting_user_id is only an assertion that the
-- server built its client for the user it authenticated. Every unavailable case
-- (malformed hash, unknown, rotated, revoked, or expired link, personal or
-- deleted list) returns no row, so callers cannot tell them apart.
create function public.accept_watchlist_invite(
  invite_token_hash text,
  acting_user_id uuid
)
returns table (
  joined boolean,
  watchlist_id uuid,
  owner_user_id uuid,
  kind text,
  name text
)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  actor_user_id uuid := (select auth.uid());
  target_watchlist_id uuid;
  locked_watchlist public.watchlists%rowtype;
  locked_link public.watchlist_invite_links%rowtype;
  changed_rows integer := 0;
begin
  -- The service role and anon present no subject; only a signed-in user joins,
  -- and only as themselves.
  if actor_user_id is null or acting_user_id is distinct from actor_user_id then
    raise exception 'Watchlist access denied.' using errcode = '42501';
  end if;

  if invite_token_hash is null or invite_token_hash !~ '^[0-9a-f]{64}$' then
    return;
  end if;

  select links.watchlist_id
  into target_watchlist_id
  from public.watchlist_invite_links as links
  where links.token_hash = invite_token_hash;

  if not found then
    return;
  end if;

  -- Lock the parent list before the link, the same order the rotation RPC
  -- uses, so the two cannot deadlock. FOR SHARE lets concurrent acceptances
  -- proceed together but conflicts with the rotation's FOR UPDATE and with a
  -- list delete: this waits for an in-flight revoke to commit, and a later
  -- revoke waits for this membership to commit.
  select *
  into locked_watchlist
  from public.watchlists as lists
  where lists.id = target_watchlist_id
  for share;

  if not found or locked_watchlist.kind <> 'shared' then
    return;
  end if;

  -- Re-read the link under the lock. Each statement here takes a fresh
  -- snapshot, so a revoke that committed while this call waited is visible.
  -- Locking the link row also holds off a direct update that skips the RPC.
  select *
  into locked_link
  from public.watchlist_invite_links as links
  where links.token_hash = invite_token_hash
    and links.watchlist_id = target_watchlist_id
  for share;

  -- clock_timestamp(), not now(): now() is fixed when the transaction starts,
  -- which may be before a lock wait that crossed the expiry.
  if not found
    or locked_link.revoked_at is not null
    or locked_link.expires_at <= clock_timestamp()
  then
    return;
  end if;

  -- The owner already has access through the permanent owner membership.
  if locked_watchlist.owner_user_id <> actor_user_id then
    -- An accepted membership is left untouched, so repeating acceptance
    -- changes nothing. A pending row is accepted in place.
    insert into public.watchlist_memberships as memberships (
      watchlist_id, user_id, role, invited_by_user_id, accepted_at
    ) values (
      target_watchlist_id, actor_user_id, 'editor',
      locked_link.created_by_user_id, now()
    )
    on conflict (watchlist_id, user_id) do update
    set
      role = 'editor',
      invited_by_user_id = excluded.invited_by_user_id,
      accepted_at = excluded.accepted_at
    where memberships.accepted_at is null;

    get diagnostics changed_rows = row_count;
  end if;

  return query select
    changed_rows > 0,
    locked_watchlist.id,
    locked_watchlist.owner_user_id,
    locked_watchlist.kind,
    locked_watchlist.name;
end;
$$;

revoke all on function public.accept_watchlist_invite(text, uuid) from public;
revoke all on function public.accept_watchlist_invite(text, uuid) from anon;
revoke all on function public.accept_watchlist_invite(text, uuid) from service_role;
grant execute on function public.accept_watchlist_invite(text, uuid) to authenticated;

comment on function public.accept_watchlist_invite(text, uuid) is
  'Joins the signed-in user to the shared list behind a live invite link. Rechecks the link under the list lock rotate_watchlist_invite_link takes; returns no row for any unavailable link.';
