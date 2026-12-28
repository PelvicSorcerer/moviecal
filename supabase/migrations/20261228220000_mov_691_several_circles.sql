-- MOV-691: a person can be in up to 10 friends circles.
--
-- No row changes. The unique constraint that kept a person in one circle goes, and
-- so changes every function that relied on it.
--
-- Rules the database holds, whoever calls it:
--
-- * create_another_friend_circle() and join_another_friend_circle() let a person be
--   in 10 circles, and refuse the eleventh with MC006.
-- * create_friend_circle() and join_friend_circle() still refuse anyone who is in a
--   circle, with MC001. App builds up to 17 use them, and those know one circle.
-- * A person's circles are counted under a lock on that person, which all four take.
--   The constraint did this for two joins at the same moment.
-- * That lock comes before the circle's, always. Nothing that holds a circle may wait
--   for it. Every other lock rule of MOV-636, MOV-643 and MOV-657 stays.
-- * Everything else already works circle by circle since MOV-690.

-- ---------------------------------------------------------------------------
-- 1. Private helpers. No API role may call them.
-- ---------------------------------------------------------------------------

-- Makes one person's creates and joins take turns until the transaction ends. A lock on
-- their id, because someone in no circle has no row to lock. Take it before any other.
create function public.lock_friend_circle_actor(actor_user_id uuid)
returns void
language plpgsql
set search_path = ''
as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('friend_circles:' || actor_user_id::text, 0)
  );
end;
$$;

-- Refuses unless one more circle keeps the person within most_circles: 1 for the
-- functions that know one circle, 10 for the others. Only under the lock above.
create function public.require_friend_circle_place(actor_user_id uuid, most_circles integer)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if (
    select count(*)
    from public.friend_circle_members as members
    where members.user_id = actor_user_id
  ) < most_circles then
    return;
  end if;

  if most_circles = 1 then
    raise exception 'Already in a friends circle.' using errcode = 'MC001';
  end if;

  raise exception 'Already in % friends circles.', most_circles using errcode = 'MC006';
end;
$$;

create function public.create_friend_circle_within(
  circle_name text,
  member_name text,
  most_circles integer
)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  actor_user_id uuid := public.require_friend_circle_actor();
  new_circle_name text := public.normalize_friend_circle_name(circle_name, 80);
  new_display_name text := public.normalize_friend_circle_name(member_name, 40);
  new_circle_id uuid;
begin
  perform public.lock_friend_circle_actor(actor_user_id);
  perform public.require_friend_circle_place(actor_user_id, most_circles);

  insert into public.friend_circles (name)
  values (new_circle_name)
  returning id into new_circle_id;

  insert into public.friend_circle_members (circle_id, user_id, display_name)
  values (new_circle_id, actor_user_id, new_display_name);

  return new_circle_id;
end;
$$;

-- The body of join_friend_circle() in MOV-636, with the person's lock before the
-- circle's. Every unavailable link (malformed, unknown, replaced, revoked, or expired,
-- or its circle is gone) returns no row, so callers cannot tell them apart.
create function public.join_friend_circle_within(
  invite_token_hash text,
  member_name text,
  most_circles integer
)
returns table (joined boolean, circle_id uuid, circle_name text)
language plpgsql
set search_path = ''
as $$
#variable_conflict use_column
declare
  actor_user_id uuid := public.require_friend_circle_actor();
  new_display_name text := public.normalize_friend_circle_name(member_name, 40);
  target_circle_id uuid;
  target_circle_name text;
begin
  select links.circle_id
  into target_circle_id
  from public.friend_circle_invite_links as links
  where links.token_hash = invite_token_hash;

  if not found then
    return;
  end if;

  perform public.lock_friend_circle_actor(actor_user_id);

  -- FOR UPDATE, where accepting a watchlist invite takes FOR SHARE: two people
  -- joining at once must be counted one after the other. It also waits for a
  -- replacement of the link in progress, and holds off a later one.
  select circles.name
  into target_circle_name
  from public.friend_circles as circles
  where circles.id = target_circle_id
  for update;

  if not found then
    return;
  end if;

  -- Read the link again under the lock. clock_timestamp(), not now(): now() is
  -- fixed when the transaction starts, which may be before the wait.
  perform 1
  from public.friend_circle_invite_links as links
  where links.token_hash = invite_token_hash
    and links.circle_id = target_circle_id
    and links.revoked_at is null
    and links.expires_at > clock_timestamp()
  for share;

  if not found then
    return;
  end if;

  if exists (
    select 1
    from public.friend_circle_members as members
    where members.circle_id = target_circle_id
      and members.user_id = actor_user_id
  ) then
    return query select false, target_circle_id, target_circle_name;
    return;
  end if;

  perform public.require_friend_circle_place(actor_user_id, most_circles);

  if (
    select count(*)
    from public.friend_circle_members as members
    where members.circle_id = target_circle_id
  ) >= 20 then
    raise exception 'This friends circle is full.' using errcode = 'MC002';
  end if;

  -- joined_at defaults to clock_timestamp(), so under the locks the order people join
  -- a circle in, and the order one person joins circles in, is that of joined_at.
  insert into public.friend_circle_members (circle_id, user_id, display_name)
  values (target_circle_id, actor_user_id, new_display_name);

  return query select true, target_circle_id, target_circle_name;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. The functions a signed-in person calls.
--
--    MC001: already in a circle, or in a different one when joining.
--    MC002: the circle is full.
--    MC006: already in 10 circles.
-- ---------------------------------------------------------------------------

create or replace function public.create_friend_circle(circle_name text, member_name text)
returns uuid
language sql
security definer
set search_path = ''
as $$
  select public.create_friend_circle_within(circle_name, member_name, 1);
$$;

comment on function public.create_friend_circle(text, text) is
  'Creates a circle with the signed-in person as its first member. MC001 if they are already in any.';

create function public.create_another_friend_circle(circle_name text, member_name text)
returns uuid
language sql
security definer
set search_path = ''
as $$
  select public.create_friend_circle_within(circle_name, member_name, 10);
$$;

comment on function public.create_another_friend_circle(text, text) is
  'Creates a circle with the signed-in person as its first member, also when they are in others. MC006 if they are already in 10.';

create or replace function public.join_friend_circle(invite_token_hash text, member_name text)
returns table (joined boolean, circle_id uuid, circle_name text)
language sql
security definer
set search_path = ''
as $$
  select answer.joined, answer.circle_id, answer.circle_name
  from public.join_friend_circle_within(invite_token_hash, member_name, 1) as answer;
$$;

comment on function public.join_friend_circle(text, text) is
  'Joins the signed-in person to the circle behind a live invite link. Changes nothing if they are already in it, MC001 if they are in any other, MC002 if it is full, and no row for any unavailable link.';

create function public.join_another_friend_circle(invite_token_hash text, member_name text)
returns table (joined boolean, circle_id uuid, circle_name text)
language sql
security definer
set search_path = ''
as $$
  select answer.joined, answer.circle_id, answer.circle_name
  from public.join_friend_circle_within(invite_token_hash, member_name, 10) as answer;
$$;

comment on function public.join_another_friend_circle(text, text) is
  'Joins the signed-in person to the circle behind a live invite link, also when they are in others. Changes nothing if they are already in it, MC006 if they are already in 10, MC002 if it is full, and no row for any unavailable link.';

-- ---------------------------------------------------------------------------
-- 3. One place per person in each circle, instead of one in total. Last, so that
--    nothing above still needs the old constraint when it goes.
-- ---------------------------------------------------------------------------

alter table public.friend_circle_members
  drop constraint friend_circle_members_user_id_key,
  add constraint friend_circle_members_circle_id_user_id_key unique (circle_id, user_id);

-- A person's circles in the order they joined them, and the account deletion's cascade.
create index friend_circle_members_user_order_idx
  on public.friend_circle_members (user_id, joined_at, id);

comment on table public.friend_circle_members is
  'Who is in which circle, one row per person and circle. In a circle, the earliest joined_at, then id, is in charge. Of a person''s circles, the one with the earliest joined_at, then id, is their first.';

-- ---------------------------------------------------------------------------
-- 4. Who may call what. Hosted projects can grant new functions to every API
--    role by default, so name them all, also those replaced above.
-- ---------------------------------------------------------------------------

revoke all on function
  public.lock_friend_circle_actor(uuid),
  public.require_friend_circle_place(uuid, integer),
  public.create_friend_circle_within(text, text, integer),
  public.join_friend_circle_within(text, text, integer),
  public.create_friend_circle(text, text),
  public.create_another_friend_circle(text, text),
  public.join_friend_circle(text, text),
  public.join_another_friend_circle(text, text)
from public, anon, authenticated, service_role;

grant execute on function
  public.create_friend_circle(text, text),
  public.create_another_friend_circle(text, text),
  public.join_friend_circle(text, text),
  public.join_another_friend_circle(text, text)
to authenticated;
