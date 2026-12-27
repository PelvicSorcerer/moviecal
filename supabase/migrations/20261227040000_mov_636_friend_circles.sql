-- MOV-636: circles of friends, who can see which movies they both want to see.
--
-- This only adds. No existing table, row, or function changes.
--
-- Rules the database holds, whoever calls it:
--
-- * A person is in one circle at most, by a unique constraint on the person.
-- * Interest is having a movie on your personal list, unwatched. A friend's
--   interest is readable only through friend_circle_shared_movies(), which
--   returns nothing the caller doesn't want to see too.
-- * The person in charge is the member with the earliest joined_at, ties broken
--   by member id. It is worked out each time and never stored, so nothing has to
--   be handed over when they go.
-- * Every function acts as the signed-in person, on their own circle, and takes
--   no person or circle from the caller.
-- * Every function that writes locks the circle row first, so joining, leaving,
--   removing, and replacing the link happen one at a time in a circle.

-- ---------------------------------------------------------------------------
-- 1. Tables.
-- ---------------------------------------------------------------------------

create table public.friend_circles (
  id uuid primary key default extensions.gen_random_uuid(),
  name text not null,
  created_at timestamptz not null default now(),
  constraint friend_circles_name_check
    check (name = btrim(name) and char_length(name) between 1 and 80)
);

comment on table public.friend_circles is
  'A group of friends who see which movies they have in common. Deleted with its last member.';

create table public.friend_circle_members (
  id uuid primary key default extensions.gen_random_uuid(),
  circle_id uuid not null references public.friend_circles (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  display_name text not null,
  joined_at timestamptz not null default clock_timestamp(),
  constraint friend_circle_members_user_id_key unique (user_id),
  constraint friend_circle_members_display_name_check
    check (display_name = btrim(display_name) and char_length(display_name) between 1 and 40)
);

comment on table public.friend_circle_members is
  'Who is in which circle, one row per person in total. The earliest joined_at, then id, is in charge.';
comment on column public.friend_circle_members.user_id is
  'The account. Not readable by signed-in clients: friends know each other by id and display_name.';
comment on column public.friend_circle_members.display_name is
  'The name the person typed for this circle, and all that friends learn about who they are.';

create index friend_circle_members_circle_order_idx
  on public.friend_circle_members (circle_id, joined_at, id);

create table public.friend_circle_invite_links (
  id uuid primary key default extensions.gen_random_uuid(),
  circle_id uuid not null references public.friend_circles (id) on delete cascade,
  token_hash text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '7 days'),
  revoked_at timestamptz,
  constraint friend_circle_invite_links_token_hash_key unique (token_hash),
  constraint friend_circle_invite_links_token_hash_check check (token_hash ~ '^[0-9a-f]{64}$'),
  constraint friend_circle_invite_links_seven_day_expiry
    check (expires_at <= created_at + interval '7 days')
);

comment on table public.friend_circle_invite_links is
  'Invite links, stored only as SHA-256 hashes of their tokens. No signed-in client can read this table.';

create index friend_circle_invite_links_circle_id_idx
  on public.friend_circle_invite_links (circle_id);

create unique index friend_circle_invite_links_one_unrevoked_per_circle
  on public.friend_circle_invite_links (circle_id)
  where revoked_at is null;

-- ---------------------------------------------------------------------------
-- 2. Reading. A signed-in client reads its own circle and members, and nothing
--    else. There is no policy for writing, and none at all for links.
-- ---------------------------------------------------------------------------

-- Security definer, because a policy on friend_circle_members that read
-- friend_circle_members itself would recurse.
create function public.current_friend_circle_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select members.circle_id
  from public.friend_circle_members as members
  where members.user_id = (select auth.uid());
$$;

comment on function public.current_friend_circle_id() is
  'The signed-in person''s circle, or null.';

alter table public.friend_circles enable row level security;
alter table public.friend_circle_members enable row level security;
alter table public.friend_circle_invite_links enable row level security;

create policy "members can view their friend circle"
  on public.friend_circles
  for select
  to authenticated
  using (id = (select public.current_friend_circle_id()));

create policy "members can view the people in their friend circle"
  on public.friend_circle_members
  for select
  to authenticated
  using (circle_id = (select public.current_friend_circle_id()));

-- Hosted projects can grant new tables to every API role by default, so start
-- from nothing.
revoke all on table public.friend_circles from public, anon, authenticated;
revoke all on table public.friend_circle_members from public, anon, authenticated;
revoke all on table public.friend_circle_invite_links from public, anon, authenticated;

grant select on table public.friend_circles to authenticated;
grant select (id, circle_id, display_name, joined_at)
  on table public.friend_circle_members to authenticated;

grant select, insert, update, delete on table public.friend_circles to service_role;
grant select, insert, update, delete on table public.friend_circle_members to service_role;
grant select, insert, update, delete on table public.friend_circle_invite_links to service_role;

-- ---------------------------------------------------------------------------
-- 3. A circle with nobody left goes away, with its link. A trigger covers every
--    way the last person can go, including the account deletion's cascade.
-- ---------------------------------------------------------------------------

create function public.delete_empty_friend_circle()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- When the last two people go at the same moment, each still sees the other.
  -- The lock makes the second wait for the first, and the check below is a new
  -- statement, so it then sees that they are gone.
  perform 1
  from public.friend_circles as circles
  where circles.id = old.circle_id
  for update;

  -- Not found: the circle itself is being deleted, and this is its cascade.
  if found and not exists (
    select 1
    from public.friend_circle_members as members
    where members.circle_id = old.circle_id
  ) then
    delete from public.friend_circles as circles
    where circles.id = old.circle_id;
  end if;

  return null;
end;
$$;

create trigger delete_empty_friend_circle
after delete on public.friend_circle_members
for each row
execute function public.delete_empty_friend_circle();

-- ---------------------------------------------------------------------------
-- 4. Private helpers for the functions below. No API role may call them.
-- ---------------------------------------------------------------------------

create function public.require_friend_circle_actor()
returns uuid
language plpgsql
stable
set search_path = ''
as $$
begin
  -- anon and the service role present no subject.
  if auth.uid() is null then
    raise exception 'Friends circle access denied.' using errcode = '42501';
  end if;

  return auth.uid();
end;
$$;

create function public.normalize_friend_circle_name(raw_name text, max_length integer)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  normalized text := btrim(regexp_replace(raw_name, '\s+', ' ', 'g'));
begin
  if normalized is null or char_length(normalized) not between 1 and max_length then
    raise exception 'Names must be 1 to % characters.', max_length using errcode = '22023';
  end if;

  return normalized;
end;
$$;

-- Locks the signed-in person's circle and returns its id, or refuses unless they
-- are the person in charge. Being in no circle gives the same refusal.
create function public.lock_friend_circle_in_charge()
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  actor_user_id uuid := public.require_friend_circle_actor();
  own_circle_id uuid;
  in_charge_user_id uuid;
begin
  select members.circle_id
  into own_circle_id
  from public.friend_circle_members as members
  where members.user_id = actor_user_id;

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

-- ---------------------------------------------------------------------------
-- 5. The functions a signed-in person calls.
--
--    MC001: already in a circle, or in a different one when joining.
--    MC002: the circle is full.
-- ---------------------------------------------------------------------------

create function public.create_friend_circle(circle_name text, member_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_user_id uuid := public.require_friend_circle_actor();
  new_circle_id uuid;
begin
  insert into public.friend_circles (name)
  values (public.normalize_friend_circle_name(circle_name, 80))
  returning id into new_circle_id;

  -- The unique constraint decides, so a join or create at the same moment can't
  -- slip past a check. Raising also undoes the circle above.
  insert into public.friend_circle_members (circle_id, user_id, display_name)
  values (
    new_circle_id, actor_user_id, public.normalize_friend_circle_name(member_name, 40)
  )
  on conflict (user_id) do nothing;

  if not found then
    raise exception 'Already in a friends circle.' using errcode = 'MC001';
  end if;

  return new_circle_id;
end;
$$;

comment on function public.create_friend_circle(text, text) is
  'Creates a circle with the signed-in person as its first member. MC001 if they are already in one.';

create function public.rotate_friend_circle_invite_link(new_token_hash text)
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

  own_circle_id := public.lock_friend_circle_in_charge();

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

comment on function public.rotate_friend_circle_invite_link(text) is
  'Replaces the circle''s invite link and returns when the new one expires. A null hash only revokes, and returns null. Person in charge only.';

-- Every unavailable link (malformed, unknown, replaced, revoked, or expired, or
-- its circle is gone) returns no row, so callers cannot tell them apart.
create function public.join_friend_circle(invite_token_hash text, member_name text)
returns table (joined boolean, circle_id uuid, circle_name text)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  actor_user_id uuid := public.require_friend_circle_actor();
  new_display_name text := public.normalize_friend_circle_name(member_name, 40);
  target_circle_id uuid;
  target_circle_name text;
  current_circle_id uuid;
begin
  select links.circle_id
  into target_circle_id
  from public.friend_circle_invite_links as links
  where links.token_hash = invite_token_hash;

  if not found then
    return;
  end if;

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

  select members.circle_id
  into current_circle_id
  from public.friend_circle_members as members
  where members.user_id = actor_user_id;

  if current_circle_id = target_circle_id then
    return query select false, target_circle_id, target_circle_name;
    return;
  end if;

  if current_circle_id is not null then
    raise exception 'Already in a friends circle.' using errcode = 'MC001';
  end if;

  if (
    select count(*)
    from public.friend_circle_members as members
    where members.circle_id = target_circle_id
  ) >= 20 then
    raise exception 'This friends circle is full.' using errcode = 'MC002';
  end if;

  -- joined_at defaults to clock_timestamp(), so under the lock the order people
  -- join in is the order of their joined_at.
  insert into public.friend_circle_members (circle_id, user_id, display_name)
  values (target_circle_id, actor_user_id, new_display_name)
  on conflict (user_id) do nothing;

  -- They joined or created another circle at the same moment.
  if not found then
    raise exception 'Already in a friends circle.' using errcode = 'MC001';
  end if;

  return query select true, target_circle_id, target_circle_name;
end;
$$;

comment on function public.join_friend_circle(text, text) is
  'Joins the signed-in person to the circle behind a live invite link. Changes nothing if they are already in it, MC001 if they are in another, MC002 if it is full, and no row for any unavailable link.';

create function public.leave_friend_circle()
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_user_id uuid := public.require_friend_circle_actor();
  own_circle_id uuid;
begin
  select members.circle_id
  into own_circle_id
  from public.friend_circle_members as members
  where members.user_id = actor_user_id;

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

comment on function public.leave_friend_circle() is
  'Takes the signed-in person out of their circle. False if they were in none.';

create function public.remove_friend_circle_member(target_member_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  own_circle_id uuid := public.lock_friend_circle_in_charge();
begin
  delete from public.friend_circle_members as members
  where members.id = target_member_id
    and members.circle_id = own_circle_id;

  return found;
end;
$$;

comment on function public.remove_friend_circle_member(uuid) is
  'Removes someone from the signed-in person''s circle. False if no such member is in it. Person in charge only.';

create function public.friend_circle_shared_movies()
returns table (movie_id bigint, member_ids uuid[])
language sql
stable
security definer
set search_path = ''
as $$
  -- Movies on a personal list and not watched, for the caller and their friends.
  with wanted as (
    select members.id as member_id, members.user_id, members.joined_at, items.movie_id
    from public.friend_circle_members as members
    join public.watchlists as lists
      on lists.owner_user_id = members.user_id and lists.kind = 'personal'
    join public.watchlist_items as items on items.watchlist_id = lists.id
    where members.circle_id = (select public.current_friend_circle_id())
      and not exists (
        select 1
        from public.watched_movies as watched
        where watched.user_id = members.user_id
          and watched.movie_id = items.movie_id
      )
  )
  select mine.movie_id, array_agg(friends.member_id order by friends.joined_at, friends.member_id)
  from wanted as mine
  join wanted as friends
    on friends.movie_id = mine.movie_id and friends.user_id <> mine.user_id
  where mine.user_id = (select auth.uid())
  group by mine.movie_id;
$$;

comment on function public.friend_circle_shared_movies() is
  'Each movie the signed-in person wants to see that others in their circle want to see too, with those members. The only way to read another person''s interest.';

-- ---------------------------------------------------------------------------
-- 6. Who may call what. Hosted projects can grant new functions to every API
--    role by default, so name them all.
-- ---------------------------------------------------------------------------

revoke all on function
  public.current_friend_circle_id(),
  public.delete_empty_friend_circle(),
  public.require_friend_circle_actor(),
  public.normalize_friend_circle_name(text, integer),
  public.lock_friend_circle_in_charge(),
  public.create_friend_circle(text, text),
  public.rotate_friend_circle_invite_link(text),
  public.join_friend_circle(text, text),
  public.leave_friend_circle(),
  public.remove_friend_circle_member(uuid),
  public.friend_circle_shared_movies()
from public, anon, authenticated, service_role;

grant execute on function
  public.current_friend_circle_id(),
  public.create_friend_circle(text, text),
  public.rotate_friend_circle_invite_link(text),
  public.join_friend_circle(text, text),
  public.leave_friend_circle(),
  public.remove_friend_circle_member(uuid),
  public.friend_circle_shared_movies()
to authenticated;
