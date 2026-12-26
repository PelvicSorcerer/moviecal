/**
 * MOV-613: deleting an account passes its shared lists to another member.
 *
 * Accounts are deleted through the auth service, the way the app does it. A few
 * cases need an open transaction or a forced failure, which the API can't
 * give, so they use psql against the local database.
 *
 * Lane: real-stack (npm run lane:real-stack)
 */
import { spawn, spawnSync } from 'node:child_process';
import { randomInt, randomUUID } from 'node:crypto';

import { createClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { Database } from '../src/lib/supabase/database';
import { createSupabaseWatchlistRepository } from '../src/lib/supabase/watchlist';
import {
  acceptWatchlistInvite,
  createSharedWatchlistInviteLink,
  deleteSharedWatchlist,
  leaveSharedWatchlist,
  removeSharedWatchlistMember,
  renameSharedWatchlist,
  WatchlistNotFoundError,
} from '../src/lib/watchlist';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
if (!new Set([
  'http://127.0.0.1:54321', 'http://localhost:54321', 'http://[::1]:54321',
]).has((url ?? '').replace(/\/$/, ''))) {
  throw new Error('MOV-613 real-stack tests require local Supabase.');
}

const DATABASE_URL = 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const PSQL_ARGS = [DATABASE_URL, '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1'];
const hasPsql = spawnSync('psql', ['--version']).status === 0;

const options = { auth: { autoRefreshToken: false, persistSession: false } };
const admin = createClient<Database>(url, serviceKey, options);
type Client = ReturnType<typeof createClient<Database>>;
type User = { id: string; client: Client };
type Joined = { user: User; acceptedAt: string | null; id?: string };

const users = new Set<string>();
const movieIds: number[] = [];

async function makeUser(): Promise<User> {
  const runId = randomUUID();
  const credentials = {
    email: `rs-mov613-${runId}@moviecal.test`,
    password: `Moviecal-${runId}-Aa1!`,
  };
  const created = await admin.auth.admin.createUser({ ...credentials, email_confirm: true });
  expect(created.error).toBeNull();
  const id = created.data.user!.id;
  users.add(id);
  const client = createClient<Database>(url, anonKey, options);
  expect((await client.auth.signInWithPassword(credentials)).error).toBeNull();
  return { id, client };
}

const makeUsers = (count: number) => Promise.all(Array.from({ length: count }, makeUser));

const deleteAccount = async (user: User) => (await admin.auth.admin.deleteUser(user.id)).error;

const accountExists = async (user: User) =>
  (await admin.auth.admin.getUserById(user.id)).data.user !== null;

function as(user: User) {
  return {
    actorUserId: user.id,
    repository: createSupabaseWatchlistRepository({ adminClient: admin, userClient: user.client }),
  };
}

async function makeList(owner: User, members: Joined[] = [], name = 'MOV-613') {
  const list = await admin.from('watchlists')
    .insert({ kind: 'shared', name, owner_user_id: owner.id }).select('id').single();
  expect(list.error).toBeNull();
  const watchlistId = list.data!.id;
  if (members.length) {
    const added = await admin.from('watchlist_memberships').insert(members.map((member) => ({
      id: member.id ?? randomUUID(),
      accepted_at: member.acceptedAt,
      invited_by_user_id: owner.id,
      role: 'editor',
      user_id: member.user.id,
      watchlist_id: watchlistId,
    })));
    expect(added.error).toBeNull();
  }
  return watchlistId;
}

async function listRow(watchlistId: string) {
  const { data, error } = await admin.from('watchlists')
    .select('name, kind, owner_user_id').eq('id', watchlistId).maybeSingle();
  expect(error).toBeNull();
  return data;
}

async function memberRows(watchlistId: string) {
  const { data, error } = await admin.from('watchlist_memberships')
    .select('id, user_id, role, accepted_at, invited_by_user_id')
    .eq('watchlist_id', watchlistId);
  expect(error).toBeNull();
  return data!;
}

const rolesOf = async (watchlistId: string) => Object.fromEntries(
  (await memberRows(watchlistId)).map((row) => [row.user_id, row.role]),
);

/** The list is gone with everything on it, or has one real, accepted owner. */
async function expectValid(watchlistId: string) {
  const list = await listRow(watchlistId);
  const rows = await memberRows(watchlistId);
  if (!list) {
    expect(rows).toEqual([]);
    return null;
  }
  const owners = rows.filter((row) => row.role === 'owner');
  expect(owners.map((row) => row.user_id)).toEqual([list.owner_user_id]);
  expect(owners[0].accepted_at).not.toBeNull();
  expect((await admin.auth.admin.getUserById(list.owner_user_id)).data.user).not.toBeNull();
  return list.owner_user_id;
}

function psql(sql: string) {
  const result = spawnSync('psql', PSQL_ARGS, { encoding: 'utf8', input: sql });
  expect(result.stderr).toBe('');
  expect(result.status).toBe(0);
  return result.stdout.trim();
}

/** Runs a statement and keeps its transaction open until commit() is called. */
async function openTransaction(statement: string) {
  const child = spawn('psql', PSQL_ARGS);
  let stdout = '';
  let stderr = '';
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  const ready = new Promise<void>((resolve, reject) => {
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
      if (stdout.includes('ready')) resolve();
    });
    child.on('close', () => reject(new Error(`psql ended early: ${stderr}`)));
  });
  const closed = new Promise<number | null>((resolve) => { child.on('close', resolve); });
  child.stdin.write(`begin;\n${statement};\n\\echo ready\n`);
  await ready;
  return {
    async commit() {
      child.stdin.end('commit;\n');
      expect(await closed, stderr).toBe(0);
    },
  };
}

/** Resolves once an account deletion is waiting for another transaction. */
async function deletionIsWaiting() {
  await expect.poll(() => psql(`
    select count(*) > 0 from pg_stat_activity
    where usename = 'supabase_auth_admin' and wait_event_type = 'Lock'
  `), { timeout: 5_000, interval: 50 }).toBe('t');
}

const day = (n: number) => `2026-07-0${n}T00:00:00+00:00`;

describe('deleting an account that owns shared lists — real database', () => {
  beforeAll(() => {
    if (process.env.CI) expect(hasPsql, 'the real-stack lane needs psql').toBe(true);
  });

  afterAll(async () => {
    for (const id of users) await admin.auth.admin.deleteUser(id);
    if (movieIds.length) await admin.from('movies').delete().in('id', movieIds);
  }, 60_000);

  it('passes each list to whoever joined it first, and deletes what nobody else is on', async () => {
    const [owner, first, second, pending] = await makeUsers(4);
    const movie = await admin.from('movies').insert({
      tmdb_id: 1_300_000_000 + randomInt(100_000_000), title: 'MOV-613', release_date: '2027-05-14',
    }).select('id').single();
    expect(movie.error).toBeNull();
    movieIds.push(movie.data!.id);

    const personal = await admin.rpc('ensure_personal_watchlist_for_user', { target_user_id: owner.id });
    expect(personal.error).toBeNull();
    // Inserted latest first, with a pending row older than both.
    const listA = await makeList(owner, [
      { user: second, acceptedAt: day(3) },
      { user: first, acceptedAt: day(2) },
      { user: pending, acceptedAt: null },
    ], 'Friday films');
    const listB = await makeList(owner, [
      { user: first, acceptedAt: day(3) },
      { user: second, acceptedAt: day(2) },
    ]);
    const alone = await makeList(owner);
    const onlyPending = await makeList(owner, [{ user: pending, acceptedAt: null }]);
    const elsewhere = await makeList(second, [{ user: owner, acceptedAt: day(1) }]);
    expect((await admin.from('watchlist_items').insert(
      [listA, alone, elsewhere].map((watchlist_id) => ({ watchlist_id, movie_id: movie.data!.id })),
    )).error).toBeNull();

    expect(await deleteAccount(owner)).toBeNull();

    expect(await listRow(listA)).toEqual({
      kind: 'shared', name: 'Friday films', owner_user_id: first.id,
    });
    expect(await rolesOf(listA)).toEqual({
      [first.id]: 'owner', [second.id]: 'editor', [pending.id]: 'editor',
    });
    const rows = await memberRows(listA);
    expect(rows.find((row) => row.user_id === first.id)?.accepted_at).toBe(day(2));
    expect(rows.find((row) => row.user_id === pending.id)?.accepted_at).toBeNull();
    expect(rows.every((row) => row.invited_by_user_id === null)).toBe(true);
    expect((await listRow(listB))?.owner_user_id).toBe(second.id);
    expect(await rolesOf(listB)).toEqual({ [first.id]: 'editor', [second.id]: 'owner' });

    for (const gone of [alone, onlyPending, personal.data as string]) {
      expect(await listRow(gone)).toBeNull();
      expect(await memberRows(gone)).toEqual([]);
    }
    expect((await listRow(elsewhere))?.owner_user_id).toBe(second.id);
    expect(await rolesOf(elsewhere)).toEqual({ [second.id]: 'owner' });

    const items = await admin.from('watchlist_items').select('watchlist_id')
      .eq('movie_id', movie.data!.id);
    expect(items.data?.map((item) => item.watchlist_id).sort()).toEqual([listA, elsewhere].sort());
  }, 60_000);

  it('breaks a tie on the join time by membership id', async () => {
    const [owner, one, two] = await makeUsers(3);
    const [low, high] = [randomUUID(), randomUUID()].sort();
    const list = await makeList(owner, [
      { user: one, acceptedAt: day(2), id: high },
      { user: two, acceptedAt: day(2), id: low },
    ]);
    expect(await deleteAccount(owner)).toBeNull();
    expect(await expectValid(list)).toBe(two.id);
  }, 60_000);

  it("gives the new owner the owner's controls and ends the old invite link", async () => {
    const [owner, next, other, joiner] = await makeUsers(4);
    const list = await makeList(owner, [
      { user: next, acceptedAt: day(1) }, { user: other, acceptedAt: day(2) },
    ]);
    const invite = async (user: User) => {
      const { inviteUrl } = await createSharedWatchlistInviteLink({
        ...as(user), baseUrl: 'https://moviecal.test', watchlistId: list,
      });
      return decodeURIComponent(new URL(inviteUrl).pathname.split('/').pop()!);
    };
    const oldToken = await invite(owner);
    expect(await deleteAccount(owner)).toBeNull();

    await expect(acceptWatchlistInvite({ ...as(joiner), token: oldToken }))
      .rejects.toBeInstanceOf(WatchlistNotFoundError);
    await expect(deleteSharedWatchlist({ ...as(other), watchlistId: list }))
      .rejects.toMatchObject({ status: 403 });

    await renameSharedWatchlist({ ...as(next), name: 'Renamed', watchlistId: list });
    expect((await listRow(list))?.name).toBe('Renamed');
    await expect(acceptWatchlistInvite({ ...as(joiner), token: await invite(next) }))
      .resolves.toMatchObject({ joined: true });
    const membershipId = (await memberRows(list)).find((row) => row.user_id === other.id)!.id;
    await removeSharedWatchlistMember({ ...as(next), membershipId, watchlistId: list });
    expect(await rolesOf(list)).toEqual({ [next.id]: 'owner', [joiner.id]: 'editor' });
    await deleteSharedWatchlist({ ...as(next), watchlistId: list });
    expect(await listRow(list)).toBeNull();
  }, 60_000);

  it('can be passed on again when the new owner deletes their account', async () => {
    const [owner, second, third] = await makeUsers(3);
    const list = await makeList(owner, [
      { user: second, acceptedAt: day(1) }, { user: third, acceptedAt: day(2) },
    ]);
    expect(await deleteAccount(owner)).toBeNull();
    expect(await expectValid(list)).toBe(second.id);
    expect(await deleteAccount(second)).toBeNull();
    expect(await expectValid(list)).toBe(third.id);
    expect(await deleteAccount(third)).toBeNull();
    expect(await expectValid(list)).toBeNull();
  }, 60_000);

  it('still refuses a new owner, for every role, while the owner has an account', async () => {
    const [owner, member] = await makeUsers(2);
    const list = await makeList(owner, [{ user: member, acceptedAt: day(1) }]);
    for (const client of [owner.client, member.client, admin]) {
      expect((await client.from('watchlists').update({ owner_user_id: member.id })
        .eq('id', list)).error).not.toBeNull();
      const direct = await client.rpc('hand_over_shared_watchlists' as never);
      expect(direct.error).not.toBeNull();
    }
    expect((await admin.from('watchlist_memberships').delete()
      .eq('watchlist_id', list).eq('user_id', owner.id)).error).not.toBeNull();
    expect(await expectValid(list)).toBe(owner.id);
  }, 60_000);

  it('stays valid when people join, leave or delete their accounts at the same moment', async () => {
    const rounds = await Promise.all(Array.from({ length: 6 }, async () => {
      const [owner, first, second, joiner] = await makeUsers(4);
      const list = await makeList(owner, [
        { user: first, acceptedAt: day(1) }, { user: second, acceptedAt: day(2) },
      ]);
      // first owns a list that owner is on, so the two deletions cross.
      const crossed = await makeList(first, [{ user: owner, acceptedAt: day(1) }]);
      const { inviteUrl } = await createSharedWatchlistInviteLink({
        ...as(owner), baseUrl: 'https://moviecal.test', watchlistId: list,
      });
      const token = decodeURIComponent(new URL(inviteUrl).pathname.split('/').pop()!);
      return { crossed, first, joiner, list, owner, second, token };
    }));

    for (const round of rounds) {
      const { crossed, first, joiner, list, owner, second, token } = round;
      await Promise.allSettled([
        deleteAccount(owner),
        deleteAccount(first),
        leaveSharedWatchlist({ ...as(second), watchlistId: list }),
        acceptWatchlistInvite({ ...as(joiner), token }),
      ]);
      await expectValid(list);
      await expectValid(crossed);

      // Postgres may refuse one side of a deadlock. Nothing is lost, and
      // trying again works.
      for (const user of [owner, first]) {
        if (await accountExists(user)) expect(await deleteAccount(user)).toBeNull();
      }
      expect([null, second.id, joiner.id]).toContain(await expectValid(list));
      expect(await expectValid(crossed)).toBeNull();
    }
  }, 120_000);

  describe.skipIf(!hasPsql)('with a transaction still open', () => {
    it.each([
      ['leaving the list', (list: string, user: User) =>
        `delete from public.watchlist_memberships where watchlist_id = '${list}' and user_id = '${user.id}'`],
      ['deleting their own account', (_list: string, user: User) =>
        `delete from auth.users where id = '${user.id}'`],
    ])('moves on to the next member when the first is %s', async (_what, statement) => {
      const [owner, first, second] = await makeUsers(3);
      const list = await makeList(owner, [
        { user: first, acceptedAt: day(1) }, { user: second, acceptedAt: day(2) },
      ]);
      const open = await openTransaction(statement(list, first));
      const deletion = deleteAccount(owner);
      await deletionIsWaiting();
      await open.commit();
      expect(await deletion).toBeNull();
      expect(await expectValid(list)).toBe(second.id);
      expect(await rolesOf(list)).toEqual({ [second.id]: 'owner' });
    }, 60_000);

    it('counts someone whose joining commits while the deletion waits', async () => {
      const [owner, joiner] = await makeUsers(2);
      const list = await makeList(owner);
      const open = await openTransaction(`
        select 1 from public.watchlists where id = '${list}' for share;
        insert into public.watchlist_memberships (watchlist_id, user_id, role, accepted_at)
        values ('${list}', '${joiner.id}', 'editor', now())`);
      const deletion = deleteAccount(owner);
      await deletionIsWaiting();
      await open.commit();
      expect(await deletion).toBeNull();
      expect(await expectValid(list)).toBe(joiner.id);
    }, 60_000);

    it('handles an owner and the first member deleted by one statement', async () => {
      const [owner, first, second] = await makeUsers(3);
      const list = await makeList(owner, [
        { user: first, acceptedAt: day(1) }, { user: second, acceptedAt: day(2) },
      ]);
      psql(`delete from auth.users where id in ('${owner.id}', '${first.id}')`);
      expect(await expectValid(list)).toBe(second.id);
    }, 60_000);

    it('keeps the account and every list when a handover fails', async () => {
      const [owner, member] = await makeUsers(2);
      const lists = [
        await makeList(owner, [{ user: member, acceptedAt: day(1) }]),
        await makeList(owner, [{ user: member, acceptedAt: day(1) }]),
        await makeList(owner),
      ];
      const before = await Promise.all(lists.map(memberRows));
      // Fail on the second list handed over, after the first one has moved.
      const failing = [lists[0], lists[1]].sort()[1];
      const name = `mov613_fail_${randomUUID().replace(/-/g, '')}`;
      psql(`
        create function public.${name}() returns trigger language plpgsql
          as $$ begin raise exception 'MOV-613 forced failure'; end; $$;
        create trigger ${name} before update of owner_user_id on public.watchlists
          for each row when (old.id = '${failing}') execute function public.${name}();
      `);
      try {
        expect(await deleteAccount(owner)).not.toBeNull();
        expect(await accountExists(owner)).toBe(true);
        for (const list of lists) expect(await expectValid(list)).toBe(owner.id);
        expect(await Promise.all(lists.map(memberRows))).toEqual(before);
      } finally {
        psql(`drop trigger ${name} on public.watchlists; drop function public.${name}();`);
      }
      expect(await deleteAccount(owner)).toBeNull();
      expect(await Promise.all(lists.map(expectValid))).toEqual([member.id, member.id, null]);
    }, 60_000);
  });
});
