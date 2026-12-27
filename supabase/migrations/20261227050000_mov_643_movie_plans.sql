-- MOV-643: plans to see a movie together. Friends in a circle (MOV-636) say which
-- showtimes they are in for, and one gets picked.
--
-- This only adds. No existing table, row, or function changes.
--
-- Rules the database holds, whoever calls it:
--
-- * Only the people in a plan can read or change it. The person who started it
--   manages it: picks, changes, cancels. Once they are gone, the person in charge
--   of the circle (MOV-636's rule) can read and manage it instead.
-- * People are circle members, not accounts. Leaving, being removed, and deleting
--   an account all delete the member row, and the foreign keys below clear the
--   person from every plan. No trigger is involved.
-- * Every function acts as the signed-in person. A plan that doesn't exist and one
--   they may not touch get the same refusal.
-- * Links come only from the server (the service role). No function takes one, so
--   nobody can put a link of their own in front of their friends.
--
-- Locks. Leaving a circle locks the circle, then what the member is in; deleting an
-- account does it the other way around. So that neither can ever deadlock with a
-- plan, a function here waits for one lock only, its first (the plan, or the circle
-- when starting one). Rows of people it takes after that with NOWAIT: if someone is
-- leaving at that very moment it fails with 55P03, changes nothing, and can be
-- tried again. The leaving never fails.

-- ---------------------------------------------------------------------------
-- 1. Tables.
-- ---------------------------------------------------------------------------

create table public.friend_plans (
  id uuid primary key,
  circle_id uuid not null references public.friend_circles (id) on delete cascade,
  movie_id bigint not null references public.movies (id) on delete cascade,
  started_by uuid references public.friend_circle_members (id) on delete set null,
  picked_time_id uuid,
  created_at timestamptz not null default now()
);

comment on table public.friend_plans is
  'A plan to see one movie with some of a friends circle. Deleted when cancelled, or with its circle.';
comment on column public.friend_plans.id is
  'Chosen by the caller, so that starting the same plan twice makes one.';
comment on column public.friend_plans.started_by is
  'The member who started and manages it. Null once they are gone; then the person in charge of the circle does.';
comment on column public.friend_plans.picked_time_id is
  'The time everyone is going to. Null until one is picked, after which marks can''t change.';

create index friend_plans_circle_id_idx on public.friend_plans (circle_id);
create index friend_plans_movie_id_idx on public.friend_plans (movie_id);
create index friend_plans_started_by_idx on public.friend_plans (started_by);

create table public.friend_plan_people (
  plan_id uuid not null references public.friend_plans (id) on delete cascade,
  member_id uuid not null references public.friend_circle_members (id) on delete cascade,
  answer text not null default 'none',
  going boolean,
  primary key (plan_id, member_id),
  constraint friend_plan_people_answer_check check (answer in ('none', 'times', 'not_this_time'))
);

comment on table public.friend_plan_people is
  'Who is in a plan: the person who started it and everyone they asked.';
comment on column public.friend_plan_people.answer is
  'none: no answer yet. times: marked at least one. not_this_time: said no, and has no marks.';
comment on column public.friend_plan_people.going is
  'Null until a time is picked. Then whether they are going to it.';

create index friend_plan_people_member_id_idx on public.friend_plan_people (member_id);

create table public.friend_plan_times (
  id uuid primary key default extensions.gen_random_uuid(),
  plan_id uuid not null references public.friend_plans (id) on delete cascade,
  theater_name text not null,
  starts_at_local timestamp without time zone not null,
  time_zone text not null,
  format text,
  city text,
  source text,
  booking_url text,
  tickets_url text,
  created_at timestamptz not null default now(),
  constraint friend_plan_times_plan_id_id_key unique (plan_id, id),
  constraint friend_plan_times_links_need_source
    check (source is not null or (booking_url is null and tickets_url is null)),
  constraint friend_plan_times_source_check check (char_length(source) between 1 and 40),
  constraint friend_plan_times_booking_url_check
    check (booking_url ~ '^https://' and char_length(booking_url) <= 2000),
  constraint friend_plan_times_tickets_url_check
    check (tickets_url ~ '^https://' and char_length(tickets_url) <= 2000)
);

comment on table public.friend_plan_times is
  'The times a plan offers. They stay when the person who added them goes.';
comment on column public.friend_plan_times.starts_at_local is
  'What the theater''s clock shows. With time_zone, the moment it starts.';
comment on column public.friend_plan_times.source is
  'The showtimes source it was found in, for the credit. Null when typed in. Written only by the server, like the links.';

-- The same showing, whoever adds it and however they capitalize it. The city is
-- left out, because a typed-in time has none.
create unique index friend_plan_times_same_time_key
  on public.friend_plan_times
  (plan_id, lower(theater_name), starts_at_local, lower(coalesce(format, '')));

-- Added now that both tables exist. Both columns: the picked time is one of this plan's.
alter table public.friend_plans
  add constraint friend_plans_picked_time_fkey
  foreign key (id, picked_time_id) references public.friend_plan_times (plan_id, id);

create table public.friend_plan_marks (
  plan_id uuid not null,
  time_id uuid not null,
  member_id uuid not null,
  primary key (time_id, member_id),
  foreign key (plan_id, time_id)
    references public.friend_plan_times (plan_id, id) on delete cascade,
  foreign key (plan_id, member_id)
    references public.friend_plan_people (plan_id, member_id) on delete cascade
);

comment on table public.friend_plan_marks is
  'Who is in for which times. Both the time and the person belong to the plan.';

create index friend_plan_marks_plan_member_idx on public.friend_plan_marks (plan_id, member_id);

-- ---------------------------------------------------------------------------
-- 2. Reading. There is no policy for writing.
-- ---------------------------------------------------------------------------

-- Security definer, because clients can't read who a member's account is, and a
-- policy on friend_plan_people that read friend_plan_people would recurse.
create function public.current_friend_plan_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  with me as (
    select members.id, members.circle_id
    from public.friend_circle_members as members
    where members.user_id = (select auth.uid())
  )
  select people.plan_id
  from me
  join public.friend_plan_people as people on people.member_id = me.id
  union
  select plans.id
  from me
  join public.friend_plans as plans on plans.circle_id = me.circle_id
  where plans.started_by is null
    and me.id = (
      select members.id
      from public.friend_circle_members as members
      where members.circle_id = me.circle_id
      order by members.joined_at, members.id
      limit 1
    );
$$;

comment on function public.current_friend_plan_ids() is
  'The plans the signed-in person may see: those they are in, and as the person in charge of a circle those whose starter is gone.';

alter table public.friend_plans enable row level security;
alter table public.friend_plan_people enable row level security;
alter table public.friend_plan_times enable row level security;
alter table public.friend_plan_marks enable row level security;

create policy "people in a plan can view it"
  on public.friend_plans
  for select
  to authenticated
  using (id in (select public.current_friend_plan_ids()));

create policy "people in a plan can view who is in it"
  on public.friend_plan_people
  for select
  to authenticated
  using (plan_id in (select public.current_friend_plan_ids()));

create policy "people in a plan can view its times"
  on public.friend_plan_times
  for select
  to authenticated
  using (plan_id in (select public.current_friend_plan_ids()));

create policy "people in a plan can view its marks"
  on public.friend_plan_marks
  for select
  to authenticated
  using (plan_id in (select public.current_friend_plan_ids()));

-- Hosted projects can grant new tables to every API role by default, so start
-- from nothing.
revoke all on table public.friend_plans from public, anon, authenticated;
revoke all on table public.friend_plan_people from public, anon, authenticated;
revoke all on table public.friend_plan_times from public, anon, authenticated;
revoke all on table public.friend_plan_marks from public, anon, authenticated;

grant select on table public.friend_plans to authenticated;
grant select on table public.friend_plan_people to authenticated;
grant select on table public.friend_plan_times to authenticated;
grant select on table public.friend_plan_marks to authenticated;

grant select, insert, update, delete on table public.friend_plans to service_role;
grant select, insert, update, delete on table public.friend_plan_people to service_role;
grant select, insert, update, delete on table public.friend_plan_times to service_role;
grant select, insert, update, delete on table public.friend_plan_marks to service_role;

-- ---------------------------------------------------------------------------
-- 3. Private helpers for the functions below. No API role may call them.
-- ---------------------------------------------------------------------------

-- Locks a plan and returns the signed-in person's member id, or refuses unless
-- they may use it (or, with to_manage, pick, change and cancel it).
create function public.lock_friend_plan(target_plan_id uuid, to_manage boolean)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  actor_user_id uuid := public.require_friend_circle_actor();
  plan public.friend_plans;
  actor_member_id uuid;
  in_charge_member_id uuid;
begin
  select plans.*
  into plan
  from public.friend_plans as plans
  where plans.id = target_plan_id
  for update;

  -- Read under the lock: a change that committed during the wait is visible. The
  -- member row is held, so that the person can't be gone before this commits.
  select members.id
  into actor_member_id
  from public.friend_circle_members as members
  where members.user_id = actor_user_id
    and members.circle_id = plan.circle_id
  for key share nowait;

  if actor_member_id is not null then
    if plan.started_by is null then
      select members.id
      into in_charge_member_id
      from public.friend_circle_members as members
      where members.circle_id = plan.circle_id
      order by members.joined_at, members.id
      limit 1;
    end if;

    if actor_member_id = coalesce(plan.started_by, in_charge_member_id) then
      return actor_member_id;
    end if;

    if not to_manage and exists (
      select 1
      from public.friend_plan_people as people
      where people.plan_id = target_plan_id
        and people.member_id = actor_member_id
    ) then
      return actor_member_id;
    end if;
  end if;

  raise exception 'Movie plan access denied.' using errcode = '42501';
end;
$$;

-- Adds times to a plan the caller has locked or just made, and returns their ids in
-- the order given. A time the plan already has keeps its row and gives its id.
create function public.insert_friend_plan_times(target_plan_id uuid, new_times jsonb)
returns uuid[]
language plpgsql
set search_path = ''
as $$
declare
  item jsonb;
  item_theater text;
  item_city text;
  item_format text;
  item_starts_at timestamp without time zone;
  item_time_id uuid;
  known_zone text;
  time_ids uuid[] := array[]::uuid[];
begin
  if new_times is null or jsonb_typeof(new_times) <> 'array'
    or jsonb_array_length(new_times) not between 1 and 50 then
    raise exception 'Give 1 to 50 times.' using errcode = '22023';
  end if;

  for item in select value from jsonb_array_elements(new_times) loop
    if jsonb_typeof(item) <> 'object' then
      raise exception 'Invalid time.' using errcode = '22023';
    end if;

    -- A link sent here is refused rather than dropped without a word.
    if item - array['theater_name', 'starts_at_local', 'time_zone', 'format', 'city'] <> '{}'::jsonb then
      raise exception 'Unknown field in a time.' using errcode = '22023';
    end if;

    item_theater := public.normalize_friend_circle_name(item ->> 'theater_name', 120);
    item_city := nullif(btrim(item ->> 'city'), '');
    item_format := nullif(btrim(item ->> 'format'), '');
    if item_city is not null then
      item_city := public.normalize_friend_circle_name(item_city, 80);
    end if;
    if item_format is not null then
      item_format := public.normalize_friend_circle_name(item_format, 80);
    end if;

    -- Exactly this shape: a cast would accept an offset and silently ignore it.
    if coalesce(item ->> 'starts_at_local', '') !~ '^20\d\d-\d\d-\d\dT\d\d:\d\d$' then
      raise exception 'Invalid date and time.' using errcode = '22023';
    end if;
    begin
      item_starts_at := (item ->> 'starts_at_local')::timestamp without time zone;
    exception when datetime_field_overflow then
      raise exception 'Invalid date and time.' using errcode = '22023';
    end;

    -- Looking a zone up is slow, and all times normally have the same one.
    if known_zone is distinct from item ->> 'time_zone' or known_zone is null then
      select zones.name
      into known_zone
      from pg_catalog.pg_timezone_names as zones
      where zones.name = item ->> 'time_zone';

      if not found then
        raise exception 'Unknown time zone.' using errcode = '22023';
      end if;
    end if;

    insert into public.friend_plan_times
      (plan_id, theater_name, starts_at_local, time_zone, format, city)
    values
      (target_plan_id, item_theater, item_starts_at, known_zone, item_format, item_city)
    on conflict (plan_id, lower(theater_name), starts_at_local, lower(coalesce(format, ''))) do nothing;

    select times.id
    into item_time_id
    from public.friend_plan_times as times
    where times.plan_id = target_plan_id
      and lower(times.theater_name) = lower(item_theater)
      and times.starts_at_local = item_starts_at
      and lower(coalesce(times.format, '')) = lower(coalesce(item_format, ''));

    time_ids := time_ids || item_time_id;
  end loop;

  if (
    select count(*) from public.friend_plan_times as times where times.plan_id = target_plan_id
  ) > 50 then
    raise exception 'This plan has too many times.' using errcode = 'MC003';
  end if;

  return time_ids;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. The functions a signed-in person calls.
--
--    MC003: the plan would hold more than 50 times.
--    MC004: a time is picked, so marks can't change.
--    MC005: that isn't the picked time (any more), or none is picked.
--    55P03: someone in the plan is leaving at this moment. Try again.
-- ---------------------------------------------------------------------------

create function public.start_friend_plan(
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

  select members.circle_id
  into own_circle_id
  from public.friend_circle_members as members
  where members.user_id = actor_user_id;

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

  -- The same answer for nobody, someone elsewhere, and someone who doesn't exist.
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
  'Starts a plan with the signed-in person and the members they ask, and returns the ids of its times in the order given. Repeating the request makes no second plan and returns the same ids.';

create function public.add_friend_plan_times(target_plan_id uuid, new_times jsonb)
returns uuid[]
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.lock_friend_plan(target_plan_id, false);
  return public.insert_friend_plan_times(target_plan_id, new_times);
end;
$$;

comment on function public.add_friend_plan_times(uuid, jsonb) is
  'Adds times to a plan and returns their ids in the order given. A time it already has is kept once. MC003 above 50.';

create function public.answer_friend_plan(
  target_plan_id uuid,
  marked_time_ids uuid[],
  not_this_time boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_member_id uuid := public.lock_friend_plan(target_plan_id, false);
  wanted_time_ids uuid[];
begin
  select coalesce(array_agg(distinct marked.time_id), '{}')
  into wanted_time_ids
  from unnest(marked_time_ids) as marked (time_id);

  if not_this_time is null or (not_this_time and cardinality(wanted_time_ids) > 0) then
    raise exception 'Mark times, or say not this time.' using errcode = '22023';
  end if;

  if (
    select plans.picked_time_id from public.friend_plans as plans where plans.id = target_plan_id
  ) is not null then
    raise exception 'A time has been picked.' using errcode = 'MC004';
  end if;

  if (
    select count(*)
    from public.friend_plan_times as times
    where times.plan_id = target_plan_id
      and times.id = any (wanted_time_ids)
  ) <> cardinality(wanted_time_ids) then
    raise exception 'Unknown time.' using errcode = '22023';
  end if;

  perform 1
  from public.friend_plan_people as people
  where people.plan_id = target_plan_id
    and people.member_id = actor_member_id
  for update nowait;

  -- The person in charge, standing in for the starter without having been asked.
  if not found then
    raise exception 'Movie plan access denied.' using errcode = '42501';
  end if;

  update public.friend_plan_people as people
  set answer = case
    when not_this_time then 'not_this_time'
    when cardinality(wanted_time_ids) > 0 then 'times'
    else 'none'
  end
  where people.plan_id = target_plan_id
    and people.member_id = actor_member_id;

  delete from public.friend_plan_marks as marks
  where marks.plan_id = target_plan_id
    and marks.member_id = actor_member_id
    and marks.time_id <> all (wanted_time_ids);

  insert into public.friend_plan_marks (plan_id, time_id, member_id)
  select target_plan_id, wanted.time_id, actor_member_id
  from unnest(wanted_time_ids) as wanted (time_id)
  on conflict do nothing;
end;
$$;

comment on function public.answer_friend_plan(uuid, uuid[], boolean) is
  'Replaces the signed-in person''s whole answer: every time they are in for, or not this time, or neither to take it back. MC004 once a time is picked.';

create function public.pick_friend_plan_time(target_plan_id uuid, target_time_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.lock_friend_plan(target_plan_id, true);

  if not exists (
    select 1
    from public.friend_plan_times as times
    where times.plan_id = target_plan_id
      and times.id = target_time_id
  ) then
    raise exception 'Unknown time.' using errcode = '22023';
  end if;

  update public.friend_plans as plans
  set picked_time_id = target_time_id
  where plans.id = target_plan_id
    and plans.picked_time_id is distinct from target_time_id;

  -- Already picked: keep who has dropped out or joined since.
  if not found then
    return;
  end if;

  perform 1
  from public.friend_plan_people as people
  where people.plan_id = target_plan_id
  for update nowait;

  update public.friend_plan_people as people
  set going = exists (
    select 1
    from public.friend_plan_marks as marks
    where marks.time_id = target_time_id
      and marks.member_id = people.member_id
  )
  where people.plan_id = target_plan_id;
end;
$$;

comment on function public.pick_friend_plan_time(uuid, uuid) is
  'Picks or changes the time. Exactly those who marked it are then going. Picking the same time again changes nothing. Only for the person who started the plan, or the person in charge once they are gone.';

create function public.set_friend_plan_going(
  target_plan_id uuid,
  target_time_id uuid,
  is_going boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_member_id uuid := public.lock_friend_plan(target_plan_id, false);
begin
  if is_going is null then
    raise exception 'Say whether you are going.' using errcode = '22023';
  end if;

  -- The caller names the time they saw, so an answer about one time never counts
  -- for another that was picked in the meantime.
  if not exists (
    select 1
    from public.friend_plans as plans
    where plans.id = target_plan_id
      and plans.picked_time_id = target_time_id
  ) then
    raise exception 'That is not the picked time.' using errcode = 'MC005';
  end if;

  perform 1
  from public.friend_plan_people as people
  where people.plan_id = target_plan_id
    and people.member_id = actor_member_id
  for update nowait;

  if not found then
    raise exception 'Movie plan access denied.' using errcode = '42501';
  end if;

  update public.friend_plan_people as people
  set going = is_going
  where people.plan_id = target_plan_id
    and people.member_id = actor_member_id;
end;
$$;

comment on function public.set_friend_plan_going(uuid, uuid, boolean) is
  'Drops the signed-in person out of the picked time, or joins them to it. MC005 if that isn''t the picked time.';

create function public.cancel_friend_plan(target_plan_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.lock_friend_plan(target_plan_id, true);

  -- The delete below cascades to these rows, and would wait for them.
  perform 1
  from public.friend_plan_people as people
  where people.plan_id = target_plan_id
  for update nowait;

  delete from public.friend_plans as plans
  where plans.id = target_plan_id;
end;
$$;

comment on function public.cancel_friend_plan(uuid) is
  'Deletes a plan and everything in it. Only for the person who started it, or the person in charge once they are gone.';

-- ---------------------------------------------------------------------------
-- 5. Who may call what. Hosted projects can grant new functions to every API
--    role by default, so name them all.
-- ---------------------------------------------------------------------------

revoke all on function
  public.current_friend_plan_ids(),
  public.lock_friend_plan(uuid, boolean),
  public.insert_friend_plan_times(uuid, jsonb),
  public.start_friend_plan(uuid, bigint, uuid[], jsonb),
  public.add_friend_plan_times(uuid, jsonb),
  public.answer_friend_plan(uuid, uuid[], boolean),
  public.pick_friend_plan_time(uuid, uuid),
  public.set_friend_plan_going(uuid, uuid, boolean),
  public.cancel_friend_plan(uuid)
from public, anon, authenticated, service_role;

grant execute on function
  public.current_friend_plan_ids(),
  public.start_friend_plan(uuid, bigint, uuid[], jsonb),
  public.add_friend_plan_times(uuid, jsonb),
  public.answer_friend_plan(uuid, uuid[], boolean),
  public.pick_friend_plan_time(uuid, uuid),
  public.set_friend_plan_going(uuid, uuid, boolean),
  public.cancel_friend_plan(uuid)
to authenticated;
