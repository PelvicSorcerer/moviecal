-- MOV-661: remember which phones get notifications, and for whom.
--
-- This only adds. No existing table, row or function changes.
--
-- Rules the database holds, whoever calls it:
--
-- * A phone belongs to one account at a time: the one that registered it last.
-- * An account has at most 10 phones, and they are deleted with it.
-- * Only the server can read or change any of this. Apple's token for a phone is
--   as private as a password.

-- ---------------------------------------------------------------------------
-- 1. The table. No signed-in client can touch it.
-- ---------------------------------------------------------------------------

create table public.push_devices (
  -- Apple says not to assume a size. Lowercase, so that one phone is one row.
  token text primary key
    constraint push_devices_token_check check (token ~ '^[0-9a-f]+$' and length(token) <= 512),
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  confirmed_at timestamptz not null default now()
);

comment on table public.push_devices is
  'The phones that get notifications for an account. Only the server can read this table. Never log a token.';
comment on column public.push_devices.created_at is
  'When this account added the phone. Starts again when the phone moves to another account.';
comment on column public.push_devices.confirmed_at is
  'When the app last said that this phone still wants notifications.';

create index push_devices_user_id_confirmed_at_idx
  on public.push_devices (user_id, confirmed_at desc);

alter table public.push_devices enable row level security;

-- Hosted projects can grant new tables to every API role by default, so start
-- from nothing.
revoke all on table public.push_devices from public, anon, authenticated;
grant select, insert, update, delete on table public.push_devices to service_role;

-- ---------------------------------------------------------------------------
-- 2. Registering and forgetting a phone.
-- ---------------------------------------------------------------------------

-- A function, so that moving a phone, confirming it and dropping an 11th are one step.
--
-- Locks. One account's calls take turns, or two new phones at once could each miss
-- the other and leave 11. Only then does a call wait for the phone's own row. The
-- phones it drops are taken with SKIP LOCKED: one that is locked is being
-- registered or deleted at this very moment, and waiting for it could deadlock.
create function public.register_push_device(target_user_id uuid, device_token text)
returns void
language plpgsql
set search_path = ''
as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('push_devices:' || target_user_id::text, 0)
  );

  -- The clock, not the transaction's start: this may have waited for its turn.
  insert into public.push_devices as devices (token, user_id, created_at, confirmed_at)
  values (device_token, target_user_id, clock_timestamp(), clock_timestamp())
  on conflict (token) do update
  set
    user_id = excluded.user_id,
    created_at = case
      when devices.user_id = excluded.user_id then devices.created_at
      else excluded.created_at
    end,
    confirmed_at = clock_timestamp();

  delete from public.push_devices as devices
  where devices.token in (
    select extra.token
    from public.push_devices as extra
    where extra.user_id = target_user_id
      and extra.token in (
        select kept_first.token
        from public.push_devices as kept_first
        where kept_first.user_id = target_user_id
        order by kept_first.confirmed_at desc, kept_first.token
        offset 10
      )
    for update skip locked
  );
end;
$$;

comment on function public.register_push_device(uuid, text) is
  'Gives a phone to an account, moving it from any other, or confirms it again. Then drops the phones confirmed longest ago beyond 10. 23503 when the account is gone. Server only.';

-- Also a function, so that the token travels in a body. A filter would put it in the
-- address of the request, and addresses are logged.
create function public.forget_push_device(target_user_id uuid, device_token text)
returns void
language sql
set search_path = ''
as $$
  delete from public.push_devices as devices
  where devices.token = device_token
    and devices.user_id = target_user_id;
$$;

comment on function public.forget_push_device(uuid, text) is
  'Forgets a phone if it is this account''s. Does not say whether it was. Server only.';

-- Hosted projects can grant new functions to every API role by default.
revoke all on function
  public.register_push_device(uuid, text),
  public.forget_push_device(uuid, text)
from public, anon, authenticated, service_role;

grant execute on function
  public.register_push_device(uuid, text),
  public.forget_push_device(uuid, text)
to service_role;
