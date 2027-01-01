/**
 * MOV-636, MOV-643, MOV-657, MOV-690 and MOV-691: friends circles, movie plans, counted lists, naming a
 * circle and being in several, called the way a signed-in person's client can.
 *
 * Two people acting at the same moment is tested with one transaction held open
 * by psql, so the order is certain rather than likely.
 *
 * Lane: real-stack (npm run lane:real-stack)
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomInt, randomUUID } from 'node:crypto';

import { createClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { Database } from '../src/lib/supabase/database';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
if (!new Set([
  'http://127.0.0.1:54321', 'http://localhost:54321', 'http://[::1]:54321',
]).has((url ?? '').replace(/\/$/, ''))) {
  throw new Error('MOV-636 real-stack tests require local Supabase.');
}

const PSQL_ARGS = [
  'postgresql://postgres:postgres@127.0.0.1:54322/postgres', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1',
];
const hasPsql = spawnSync('psql', ['--version']).status === 0;

const options = { auth: { autoRefreshToken: false, persistSession: false } };
const admin = createClient<Database>(url, serviceKey, options);
type Client = ReturnType<typeof createClient<Database>>;
type User = { id: string; client: Client };

const DENIED = '42501';
const INVALID = '22023';
const IN_A_CIRCLE = 'MC001';
const FULL = 'MC002';

const users = new Set<string>();
const movieIds: number[] = [];

async function makeAccount() {
  const runId = randomUUID();
  const credentials = { email: `rs-mov636-${runId}@moviecal.test`, password: `Moviecal-${runId}-Aa1!` };
  const created = await admin.auth.admin.createUser({ ...credentials, email_confirm: true });
  expect(created.error).toBeNull();
  const id = created.data.user!.id;
  users.add(id);
  return { credentials, id };
}

async function makeUser(): Promise<User> {
  const { credentials, id } = await makeAccount();
  const client = createClient<Database>(url, anonKey, options);
  expect((await client.auth.signInWithPassword(credentials)).error).toBeNull();
  return { id, client };
}

const makeUsers = (count: number) => Promise.all(Array.from({ length: count }, makeUser));
const deleteAccount = async (user: User) => (await admin.auth.admin.deleteUser(user.id)).error;
const newHash = () => createHash('sha256').update(randomUUID()).digest('hex');

/** The value a call returned. Fails the test if it was refused. */
async function ok<T>(call: PromiseLike<{ data: T; error: unknown }>): Promise<T> {
  const { data, error } = await call;
  expect(error).toBeNull();
  return data;
}

/** The error code of a call that must be refused. */
async function refusal(call: PromiseLike<{ error: { code: string } | null }>) {
  const { error } = await call;
  expect(error).not.toBeNull();
  return error!.code;
}

const create = (user: User, circle_name = 'Movie night', member_name = 'Someone') =>
  user.client.rpc('create_friend_circle', { circle_name, member_name });
const join = (user: User, invite_token_hash: string, member_name = 'Someone') =>
  user.client.rpc('join_friend_circle', { invite_token_hash, member_name });
const rotate = (user: User, new_token_hash: string | null) =>
  user.client.rpc('rotate_friend_circle_invite_link', { new_token_hash });
const leave = (user: User) => user.client.rpc('leave_friend_circle');
const remove = (user: User, target_member_id: string) =>
  user.client.rpc('remove_friend_circle_member', { target_member_id });

async function newLink(user: User) {
  const hash = newHash();
  expect(await ok(rotate(user, hash))).not.toBeNull();
  return hash;
}

/** A circle whose members joined in the order given. */
async function makeCircle(...members: User[]) {
  const [first, ...others] = members;
  const id = (await ok(create(first)))!;
  const hash = await newLink(first);
  for (const other of others) expect(await ok(join(other, hash))).toHaveLength(1);
  return { hash, id };
}

const memberRows = (circleId: string) => ok(admin.from('friend_circle_members')
  .select('id, user_id, display_name, joined_at').eq('circle_id', circleId)
  .order('joined_at').order('id'));
const memberIds = async (circleId: string) => (await memberRows(circleId))!.map((row) => row.user_id);
const memberIdOf = async (user: User) => (await ok(admin.from('friend_circle_members')
  .select('id').eq('user_id', user.id).single()))!.id;
const circleOf = async (user: User) => (await ok(admin.from('friend_circle_members')
  .select('circle_id').eq('user_id', user.id).maybeSingle()))?.circle_id ?? null;

/** Expects the circle and its links to be gone, or to be there with someone in it. */
async function expectCircle(circleId: string, exists: boolean) {
  const circles = await ok(admin.from('friend_circles').select('id').eq('id', circleId));
  expect(circles).toHaveLength(exists ? 1 : 0);
  if (exists) return;
  expect(await memberRows(circleId)).toEqual([]);
  expect(await ok(admin.from('friend_circle_invite_links').select('id').eq('circle_id', circleId)))
    .toEqual([]);
}

/** What a client can read for itself. */
async function visibleTo(client: Client) {
  const circles = await ok(client.from('friend_circles').select('id, name'));
  const members = await ok(client.from('friend_circle_members').select('id, display_name'));
  return { circles, names: members!.map((row) => row.display_name).sort() };
}

async function makeMovie() {
  const movie = await ok(admin.from('movies').insert({
    tmdb_id: 1_400_000_000 + randomInt(100_000_000), title: 'MOV-636', release_date: '2027-05-14',
  }).select('id').single());
  movieIds.push(movie!.id);
  return movie!.id;
}

async function want(user: User, ...movies: number[]) {
  const watchlist_id = (await ok(admin.rpc('ensure_personal_watchlist_for_user', {
    target_user_id: user.id,
  })))!;
  await ok(admin.from('watchlist_items').insert(movies.map((movie_id) => ({ movie_id, watchlist_id }))));
}

const watched = (user: User, movie_id: number) =>
  ok(admin.from('watched_movies').insert({ movie_id, user_id: user.id }));

/** The movies someone shares, each with the member ids that share it. */
async function sharedBy(user: User) {
  const rows = await ok(user.client.rpc('friend_circle_shared_movies'));
  return Object.fromEntries(rows!.map((row) => [row.movie_id, row.member_ids]));
}

/** Runs statements and keeps their transaction open until commit() is called. */
async function openTransaction(statements: string) {
  const child = spawn('psql', PSQL_ARGS);
  let stdout = '';
  let stderr = '';
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  const closed = new Promise<number | null>((resolve) => { child.on('close', resolve); });
  const ready = new Promise<void>((resolve, reject) => {
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
      if (stdout.includes('ready')) resolve();
    });
    child.on('close', () => reject(new Error(`psql ended early: ${stderr}`)));
  });
  child.stdin.write(`begin;\nselect 'pid=' || pg_backend_pid();\n${statements};\n\\echo ready\n`);
  await ready;
  const pid = /pid=(\d+)/.exec(stdout)![1];
  return {
    /** Resolves once this many calls are waiting for this transaction. */
    async blocks(count = 1) {
      await expect.poll(() => spawnSync('psql', PSQL_ARGS, {
        encoding: 'utf8',
        input: `select count(*) from pg_stat_activity where ${pid} = any(pg_blocking_pids(pid));`,
      }).stdout.trim(), { timeout: 5_000, interval: 50 }).toBe(String(count));
    },
    async commit() {
      child.stdin.end('commit;\n');
      expect(await closed, stderr).toBe(0);
    },
    /** Runs more statements and commits. Resolves to the error, or to nothing if all went well. */
    async finish(more: string) {
      child.stdin.end(`${more};\ncommit;\n`);
      return (await closed) === 0 ? '' : stderr;
    },
  };
}

/** Statements run as a signed-in person, inside openTransaction(). */
const actingAs = (user: User, call: string) => `
  select set_config('request.jwt.claims', '{"sub":"${user.id}","role":"authenticated"}', true);
  set local role authenticated;
  select ${call}`;

/** Starts a call now, so that it can be left waiting. */
const start = <T>(call: PromiseLike<T>) => Promise.resolve(call);

beforeAll(() => {
  if (process.env.CI) expect(hasPsql, 'the real-stack lane needs psql').toBe(true);
});

afterAll(async () => {
  for (const id of users) await admin.auth.admin.deleteUser(id);
  if (movieIds.length) await admin.from('movies').delete().in('id', movieIds);
}, 60_000);

describe('friends circles — real database', () => {
  it('creates a circle, tidies names, and refuses bad ones', async () => {
    const [ana] = await makeUsers(1);
    for (const [circle, member] of [
      ['', 'Ana'], ['   ', 'Ana'], ['x'.repeat(81), 'Ana'], ['Film club', '\n\t '], ['Film club', 'x'.repeat(41)],
    ]) {
      expect(await refusal(create(ana, circle, member))).toBe(INVALID);
    }
    expect(await refusal(create(ana, null as never, 'Ana'))).toBe(INVALID);
    expect(await circleOf(ana)).toBeNull();

    const id = await ok(create(ana, '  Film \n club ', ' Ana  B '));
    expect(await visibleTo(ana.client)).toEqual({ circles: [{ id, name: 'Film club' }], names: ['Ana B'] });
    expect(await ok(ana.client.rpc('current_friend_circle_id'))).toBe(id);

    // A second circle is refused, and leaves no empty circle behind.
    const name = `second-${randomUUID()}`;
    expect(await refusal(create(ana, name, 'Ana'))).toBe(IN_A_CIRCLE);
    expect(await ok(admin.from('friend_circles').select('id').eq('name', name))).toEqual([]);
  }, 60_000);

  it('joins once, and refuses someone who is in another circle', async () => {
    const [ana, ben, cat] = await makeUsers(3);
    const { hash, id } = await makeCircle(ana);
    const other = await makeCircle(cat);

    expect(await refusal(join(ben, hash, ' '))).toBe(INVALID);
    expect(await ok(join(ben, hash, 'Ben')))
      .toEqual([{ joined: true, circle_id: id, circle_name: 'Movie night' }]);
    const before = await memberRows(id);
    expect(await ok(join(ben, hash, 'Benjamin')))
      .toEqual([{ joined: false, circle_id: id, circle_name: 'Movie night' }]);
    expect(await memberRows(id)).toEqual(before);

    expect(await refusal(join(cat, hash))).toBe(IN_A_CIRCLE);
    expect(await circleOf(cat)).toBe(other.id);
    expect(await memberIds(id)).toEqual([ana.id, ben.id]);
  }, 60_000);

  it('gives malformed, unknown, replaced, revoked and expired links one answer', async () => {
    const [ana, ben] = await makeUsers(2);
    const { hash: replaced, id } = await makeCircle(ana);
    const revoked = await newLink(ana);
    expect(await ok(rotate(ana, null))).toBeNull();
    const expired = await newLink(ana);
    await ok(admin.from('friend_circle_invite_links').update({
      created_at: new Date(Date.now() - 2 * 86_400_000).toISOString(),
      expires_at: new Date(Date.now() - 1_000).toISOString(),
    }).eq('token_hash', expired));

    for (const hash of [replaced, revoked, expired, newHash(), 'nope', '', null as never]) {
      expect(await ok(join(ben, hash))).toEqual([]);
    }
    expect(await circleOf(ben)).toBeNull();

    // A refused replacement keeps the live link; a real one lasts seven days.
    const live = await newLink(ana);
    expect(await refusal(rotate(ana, 'not-a-hash'))).toBe(INVALID);
    expect(await refusal(rotate(ana, replaced))).toBe('23505');
    const links = await ok(admin.from('friend_circle_invite_links')
      .select('token_hash, created_at, expires_at').eq('circle_id', id).is('revoked_at', null));
    expect(links!.map((link) => link.token_hash)).toEqual([live]);
    expect(Date.parse(links![0].expires_at) - Date.parse(links![0].created_at)).toBe(7 * 86_400_000);
  }, 60_000);

  it('holds at most 20 people', async () => {
    const [ana, ben, cat] = await makeUsers(3);
    const { hash, id } = await makeCircle(ana);
    const others = await Promise.all(Array.from({ length: 18 }, makeAccount));
    await ok(admin.from('friend_circle_members').insert(others.map((other) => ({
      circle_id: id, display_name: 'Someone', user_id: other.id,
    }))));

    // One place left, two people at once.
    const results = await Promise.all([join(ben, hash), join(cat, hash)]);
    expect(results.map((result) => result.error?.code ?? 'joined').sort()).toEqual([FULL, 'joined']);
    expect(await memberIds(id)).toHaveLength(20);
    expect(await ok(join(ana, hash))).toMatchObject([{ joined: false }]);
  }, 60_000);

  it('puts only the longest member in charge, and passes that on when they go', async () => {
    const [ana, ben, cat, dan] = await makeUsers(4);
    const { hash, id } = await makeCircle(ana, ben, cat, dan);
    const elsewhere = await makeCircle(...await makeUsers(2));
    const [outsider] = await memberRows(elsewhere.id) ?? [];

    for (const member of [ben, cat]) {
      expect(await refusal(rotate(member, newHash()))).toBe(DENIED);
      expect(await refusal(rotate(member, null))).toBe(DENIED);
      expect(await refusal(remove(member, await memberIdOf(dan)))).toBe(DENIED);
    }
    expect(await ok(remove(ana, outsider.id))).toBe(false);
    expect(await ok(remove(ana, randomUUID()))).toBe(false);
    expect(await memberIds(elsewhere.id)).toHaveLength(2);
    expect(await ok(remove(ana, await memberIdOf(dan)))).toBe(true);
    expect(await memberIds(id)).toEqual([ana.id, ben.id, cat.id]);

    // Leaving, then an account deletion: nothing else changes, the link included.
    const rows = (await memberRows(id))!;
    expect(await ok(leave(ana))).toBe(true);
    expect(await ok(leave(ana))).toBe(false);
    expect(await memberRows(id)).toEqual(rows.slice(1));
    expect(await refusal(rotate(ana, newHash()))).toBe(DENIED);
    expect(await refusal(rotate(cat, newHash()))).toBe(DENIED);
    expect(await ok(join(dan, hash))).toMatchObject([{ joined: true }]);
    await newLink(ben);
    expect(await deleteAccount(ben)).toBeNull();
    expect(await memberIds(id)).toEqual([cat.id, dan.id]);
    await newLink(cat);
  }, 60_000);

  it('breaks a tie on the join time by member id', async () => {
    const [ana, ben] = await makeUsers(2);
    const { id } = await makeCircle(ana, ben);
    await ok(admin.from('friend_circle_members')
      .update({ joined_at: '2027-01-01T00:00:00Z' }).eq('circle_id', id));
    const [first, second] = (await memberRows(id))!.map((row) => (row.user_id === ana.id ? ana : ben));
    await newLink(first);
    expect(await refusal(rotate(second, newHash()))).toBe(DENIED);
  }, 60_000);

  it('shares only movies both want to see and neither has watched', async () => {
    const [ana, ben, cat, outsider] = await makeUsers(4);
    const { id } = await makeCircle(ana, ben, cat);
    await makeCircle(outsider);
    const movies = await Promise.all(Array.from({ length: 6 }, makeMovie));
    const [all, two, onlyBen, anaWatched, benWatched, onSharedList] = movies;
    await want(ana, all, two, anaWatched, benWatched, onSharedList);
    await want(ben, all, two, onlyBen, anaWatched, benWatched);
    await want(cat, all, benWatched);
    await want(outsider, ...movies);
    await watched(ana, anaWatched);
    await watched(ben, benWatched);
    // Ben has this one only on a shared list, which doesn't count unless they turn it on.
    const list = await ok(admin.from('watchlists')
      .insert({ kind: 'shared', name: 'MOV-636', owner_user_id: ben.id }).select('id').single());
    await ok(admin.from('watchlist_items').insert({ movie_id: onSharedList, watchlist_id: list!.id }));

    const [a, b, c] = (await memberRows(id))!.map((row) => row.id);
    expect(await sharedBy(ana)).toEqual({ [all]: [b, c], [two]: [b], [benWatched]: [c] });
    expect(await sharedBy(ben)).toEqual({ [all]: [a, c], [two]: [a] });
    expect(await sharedBy(cat)).toEqual({ [all]: [a, b], [benWatched]: [a] });
    expect(await sharedBy(outsider)).toEqual({});

    // The next request follows a new mark and someone going.
    await watched(cat, all);
    expect(await sharedBy(cat)).toEqual({ [benWatched]: [a] });
    expect(await sharedBy(ben)).toEqual({ [all]: [a], [two]: [a] });
    await ok(leave(ben));
    expect(await sharedBy(ana)).toEqual({ [benWatched]: [c] });
    expect(await sharedBy(ben)).toEqual({});
  }, 60_000);

  it('hides people from each other after leaving, removal and account deletion', async () => {
    const [ana, ben, cat, dan] = await makeUsers(4);
    const id = (await ok(create(ana, 'Movie night', 'Ana')))!;
    const hash = await newLink(ana);
    for (const [user, name] of [[ben, 'Ben'], [cat, 'Cat'], [dan, 'Dan']] as const) await ok(join(user, hash, name));
    const movie = await makeMovie();
    for (const user of [ana, ben, cat, dan]) await want(user, movie);
    const nothing = { circles: [], names: [] };
    expect((await visibleTo(ben.client)).names).toEqual(['Ana', 'Ben', 'Cat', 'Dan']);

    await ok(leave(ben));
    await ok(remove(ana, await memberIdOf(cat)));
    expect(await deleteAccount(dan)).toBeNull();
    for (const gone of [ben, cat]) {
      expect(await visibleTo(gone.client)).toEqual(nothing);
      expect(await sharedBy(gone)).toEqual({});
    }
    expect(await visibleTo(ana.client)).toEqual({ circles: [{ id, name: 'Movie night' }], names: ['Ana'] });
    expect(await sharedBy(ana)).toEqual({});
  }, 60_000);

  it('gives a direct client no way in', async () => {
    const [ana, ben, outsider] = await makeUsers(3);
    const { id } = await makeCircle(ana, ben);
    await makeCircle(outsider);
    const anon = createClient<Database>(url, anonKey, options);

    for (const table of ['friend_circles', 'friend_circle_members'] as const) {
      const column = table === 'friend_circles' ? 'id' : 'circle_id';
      expect(await ok(outsider.client.from(table).select('id').eq(column as 'id', id))).toEqual([]);
      expect(await refusal(anon.from(table).select('id'))).toBe(DENIED);
    }
    // Not even a member, or the person in charge, can read a link or an account id.
    for (const client of [ana.client, ben.client, outsider.client, anon]) {
      expect(await refusal(client.from('friend_circle_invite_links').select('id'))).toBe(DENIED);
      expect(await refusal(client.from('friend_circle_members').select('user_id'))).toBe(DENIED);
    }

    const before = await memberRows(id);
    for (const { client } of [ana, ben, outsider]) {
      expect(await refusal(client.from('friend_circles').insert({ name: 'Mine' }))).toBe(DENIED);
      expect(await refusal(client.from('friend_circles').update({ name: 'Mine' }).eq('id', id))).toBe(DENIED);
      expect(await refusal(client.from('friend_circles').delete().eq('id', id))).toBe(DENIED);
      expect(await refusal(client.from('friend_circle_members')
        .insert({ circle_id: id, display_name: 'Me', user_id: outsider.id }))).toBe(DENIED);
      expect(await refusal(client.from('friend_circle_members')
        .update({ joined_at: '2020-01-01T00:00:00Z' }).eq('circle_id', id))).toBe(DENIED);
      expect(await refusal(client.from('friend_circle_members').delete().eq('circle_id', id))).toBe(DENIED);
    }
    expect(await memberRows(id)).toEqual(before);

    // The functions need a person, and the helpers can't be called at all.
    for (const client of [anon, admin]) {
      const caller = { id: '', client };
      expect(await refusal(create(caller))).toBe(DENIED);
      expect(await refusal(join(caller, newHash()))).toBe(DENIED);
      expect(await refusal(rotate(caller, null))).toBe(DENIED);
      expect(await refusal(leave(caller))).toBe(DENIED);
      expect(await refusal(remove(caller, randomUUID()))).toBe(DENIED);
      expect(await refusal(client.rpc('friend_circle_shared_movies'))).toBe(DENIED);
      expect(await refusal(client.rpc('current_friend_circle_id'))).toBe(DENIED);
    }
    expect(await refusal(ana.client.rpc('require_friend_circle_actor' as never))).toBe(DENIED);
  }, 60_000);

  it('deletes a circle and its link with the last person, however they go', async () => {
    const [ana, ben] = await makeUsers(2);
    const left = await makeCircle(ana);
    await ok(leave(ana));
    await expectCircle(left.id, false);
    expect(await ok(join(ben, left.hash))).toEqual([]);

    const removed = await makeCircle(ana);
    await ok(remove(ana, await memberIdOf(ana)));
    await expectCircle(removed.id, false);

    const { id } = await makeCircle(ana, ben);
    expect(await deleteAccount(ana)).toBeNull();
    await expectCircle(id, true);
    expect(await deleteAccount(ben)).toBeNull();
    await expectCircle(id, false);
  }, 60_000);

  it('still passes shared lists on when someone in a circle deletes their account', async () => {
    const [ana, ben] = await makeUsers(2);
    const { id } = await makeCircle(ana, ben);
    const list = (await ok(admin.from('watchlists')
      .insert({ kind: 'shared', name: 'MOV-636', owner_user_id: ana.id }).select('id').single()))!.id;
    await ok(admin.from('watchlist_memberships').insert({
      accepted_at: new Date().toISOString(), role: 'editor', user_id: ben.id, watchlist_id: list,
    }));

    expect(await deleteAccount(ana)).toBeNull();
    expect(await ok(admin.from('watchlists').select('owner_user_id').eq('id', list)))
      .toEqual([{ owner_user_id: ben.id }]);
    expect(await memberIds(id)).toEqual([ben.id]);
  }, 60_000);

  describe.skipIf(!hasPsql)('at the same moment', () => {
    it('lets one person into only one of two circles', async () => {
      const [ana, ben, cat] = await makeUsers(3);
      const first = await makeCircle(ana);
      const second = await makeCircle(ben);
      const open = await openTransaction(actingAs(cat, `joined from public.join_friend_circle('${first.hash}', 'Cat')`));
      const joining = start(join(cat, second.hash));
      const creating = start(create(cat));
      await open.blocks(2);
      await open.commit();
      expect(await refusal(joining)).toBe(IN_A_CIRCLE);
      expect(await refusal(creating)).toBe(IN_A_CIRCLE);
      expect(await circleOf(cat)).toBe(first.id);
      expect(await memberIds(second.id)).toEqual([ben.id]);
    }, 60_000);

    it.each([
      ['revoked', 'null'], ['replaced', `'${newHash()}'`],
    ])('adds nobody through a link that is %s while they join', async (_what, replacement) => {
      const [ana, ben] = await makeUsers(2);
      const { hash, id } = await makeCircle(ana);
      const open = await openTransaction(actingAs(ana, `public.rotate_friend_circle_invite_link(${replacement})`));
      const joining = start(join(ben, hash));
      await open.blocks();
      await open.commit();
      expect(await ok(joining)).toEqual([]);
      expect(await memberIds(id)).toEqual([ana.id]);
    }, 60_000);

    it('adds nobody through a link that expires while they wait', async () => {
      const [ana, ben] = await makeUsers(2);
      const { hash, id } = await makeCircle(ana);
      await ok(admin.from('friend_circle_invite_links')
        .update({ expires_at: new Date(Date.now() + 1_500).toISOString() }).eq('token_hash', hash));
      const open = await openTransaction(`select 1 from public.friend_circles where id = '${id}' for update`);
      const joining = start(join(ben, hash));
      await open.blocks();
      await new Promise((resolve) => { setTimeout(resolve, 2_000); });
      await open.commit();
      expect(await ok(joining)).toEqual([]);
      expect(await memberIds(id)).toEqual([ana.id]);
    }, 60_000);

    it('refuses someone who stopped being in charge while they waited', async () => {
      const [ana, ben, cat] = await makeUsers(3);
      const { id } = await makeCircle(ana, ben, cat);
      const target = await memberIdOf(cat);
      const open = await openTransaction(actingAs(ana, 'public.leave_friend_circle()'));
      const removing = start(remove(ana, target));
      await open.blocks();
      await open.commit();
      expect(await refusal(removing)).toBe(DENIED);
      expect(await memberIds(id)).toEqual([ben.id, cat.id]);
    }, 60_000);

    it.each(['leaves', 'deletes their account'])('deletes the circle when the last two go and one %s', async (how) => {
      const [ana, ben] = await makeUsers(2);
      const { id } = await makeCircle(ana, ben);
      const open = await openTransaction(`delete from auth.users where id = '${ana.id}'`);
      const going = start<unknown>(how === 'leaves' ? ok(leave(ben)) : deleteAccount(ben));
      await open.blocks();
      await open.commit();
      expect(await going).toBe(how === 'leaves' ? true : null);
      await expectCircle(id, false);
    }, 60_000);

    it('keeps a circle that someone joins as the last person leaves', async () => {
      const [ana, ben] = await makeUsers(2);
      const { hash, id } = await makeCircle(ana);
      const open = await openTransaction(actingAs(ben, `joined from public.join_friend_circle('${hash}', 'Ben')`));
      const leaving = start(leave(ana));
      await open.blocks();
      await open.commit();
      expect(await ok(leaving)).toBe(true);
      expect(await memberIds(id)).toEqual([ben.id]);
    }, 60_000);
  });
});

// Counted lists (MOV-657).

const setCounts = (user: User, target_watchlist_id: string, counts: boolean) =>
  user.client.rpc('set_friend_circle_list_counts', { counts, target_watchlist_id });
const countedBy = async (user: User) =>
  (await ok(user.client.rpc('current_friend_circle_counted_list_ids')))!.sort();

/** A shared list that holds these movies. Its first person owns it. */
async function makeList(people: User[], ...movies: number[]) {
  const [owner, ...others] = people;
  const list = (await ok(admin.from('watchlists')
    .insert({ kind: 'shared', name: 'MOV-657', owner_user_id: owner.id }).select('id').single()))!.id;
  for (const other of others) await addToList(list, other);
  if (movies.length) {
    await ok(admin.from('watchlist_items').insert(movies.map((movie_id) => ({ movie_id, watchlist_id: list }))));
  }
  return list;
}

const addToList = (watchlist_id: string, user: User, accepted_at: string | null = new Date().toISOString()) =>
  ok(admin.from('watchlist_memberships').insert({ accepted_at, role: 'editor', user_id: user.id, watchlist_id }));
const leaveList = (watchlist_id: string, user: User) => ok(admin.from('watchlist_memberships').delete()
  .eq('watchlist_id', watchlist_id).eq('user_id', user.id));
const choicesAbout = async (watchlist_id: string) =>
  (await ok(admin.from('friend_circle_counted_lists').select().eq('watchlist_id', watchlist_id)))!;

/** The movies someone shares that everyone named already shares a counted list for. */
const knownTo = async (user: User) => (await ok(user.client.rpc('friend_circle_shared_movies')))!
  .filter((row) => row.already_known).map((row) => row.movie_id).sort();

describe('counted lists — real database', () => {
  it('counts a chosen shared list for the person who chose it, in both directions', async () => {
    const [ana, ben, cat, outsider] = await makeUsers(4);
    const { id } = await makeCircle(ana, ben, cat);
    const [a, b, c] = (await memberRows(id))!.map((row) => row.id);
    const [both, benOnly, onTwoLists, unmatched] = await Promise.all(Array.from({ length: 4 }, makeMovie));
    // Ana's lists are shared with Cat, who never chooses either.
    const list = await makeList([ana, cat, outsider], both, onTwoLists, unmatched);
    const second = await makeList([ana, cat], onTwoLists);
    const bens = await makeList([ben], onTwoLists);
    await want(ben, both, benOnly);
    await want(ana, onTwoLists);
    for (const user of [ana, ben, cat]) {
      expect(await sharedBy(user)).toEqual({});
      expect(await countedBy(user)).toEqual([]);
    }

    // On My Watchlist for one and a counted list for the other.
    await ok(setCounts(ana, list, true));
    await ok(setCounts(ana, list, true));
    expect(await countedBy(ana)).toEqual([list]);
    expect(await sharedBy(ana)).toEqual({ [both]: [b] });
    expect(await sharedBy(ben)).toEqual({ [both]: [a] });

    // On a counted list for each, and on three of Ana's: Ana is named once.
    await ok(setCounts(ana, second, true));
    await ok(setCounts(ben, bens, true));
    expect(await countedBy(ana)).toEqual([list, second].sort());
    expect(await sharedBy(ana)).toEqual({ [both]: [b], [onTwoLists]: [b] });
    expect(await sharedBy(ben)).toEqual({ [both]: [a], [onTwoLists]: [a] });
    expect(await knownTo(ana)).toEqual([]);

    // Cat is on both of Ana's lists. Nothing counts for them, and they aren't told.
    expect(await sharedBy(cat)).toEqual({});
    expect(await countedBy(cat)).toEqual([]);
    expect(JSON.stringify([await sharedBy(ana), await sharedBy(ben)])).not.toContain(c);
    // The rows hold a movie, members and a flag: nothing that names a list.
    for (const row of (await ok(ben.client.rpc('friend_circle_shared_movies')))!) {
      expect(Object.keys(row).sort()).toEqual(['already_known', 'member_ids', 'movie_id']);
    }

    await ok(setCounts(ana, list, false));
    await ok(setCounts(ana, list, false));
    expect(await countedBy(ana)).toEqual([second]);
    expect(await sharedBy(ana)).toEqual({ [onTwoLists]: [b] });
    expect(await sharedBy(ben)).toEqual({ [onTwoLists]: [a] });
  }, 60_000);

  it('knows which movies two people share only through a list they both count', async () => {
    const [ana, ben, cat] = await makeUsers(3);
    const { id } = await makeCircle(ana, ben, cat);
    const [a, b, c] = (await memberRows(id))!.map((row) => row.id);
    const [movieA, movieB] = await Promise.all([makeMovie(), makeMovie()]);
    const list = await makeList([ana, ben, cat], movieA, movieB);
    await ok(setCounts(ana, list, true));
    await ok(setCounts(ben, list, true));
    // Having it on My Watchlist as well doesn't make it news.
    await want(ana, movieA);
    await want(ben, movieA);

    expect(await sharedBy(ana)).toEqual({ [movieA]: [b], [movieB]: [b] });
    expect(await knownTo(ana)).toEqual([movieA, movieB].sort());
    expect(await knownTo(ben)).toEqual([movieA, movieB].sort());

    // A third friend wants one another way: news to everyone, naming everyone.
    await want(cat, movieA);
    expect(await sharedBy(ana)).toEqual({ [movieA]: [b, c], [movieB]: [b] });
    expect(await sharedBy(cat)).toEqual({ [movieA]: [a, b] });
    expect(await knownTo(ana)).toEqual([movieB]);
    expect(await knownTo(ben)).toEqual([movieB]);
    expect(await knownTo(cat)).toEqual([]);

    // Known again once Cat counts the list too, or through a different list for each.
    await ok(setCounts(cat, list, true));
    expect(await knownTo(cat)).toEqual([movieA, movieB].sort());
    await ok(setCounts(cat, list, false));
    const other = await makeList([cat, ana], movieA);
    await ok(setCounts(cat, other, true));
    await ok(setCounts(ana, other, true));
    expect(await knownTo(ana)).toEqual([movieA, movieB].sort());
    // Ben and Cat have no list in common that both count.
    expect(await knownTo(ben)).toEqual([movieB]);

    // Watched by one: it stops counting for them only.
    await watched(ben, movieA);
    expect(await sharedBy(ben)).toEqual({ [movieB]: [a] });
    expect(await sharedBy(ana)).toEqual({ [movieA]: [c], [movieB]: [b] });
    expect(await sharedBy(cat)).toEqual({ [movieA]: [a] });
  }, 60_000);

  it('forgets a choice with the list, the membership, the circle or the account', async () => {
    const [ana, ben, cat] = await makeUsers(3);
    const { hash } = await makeCircle(ana, ben);
    const target = await makeMovie();
    await want(ana, target);
    const list = await makeList([cat, ben], target);
    const matches = async () => Object.keys(await sharedBy(ana)).length;
    const countIt = async () => {
      await ok(setCounts(ben, list, true));
      expect(await matches()).toBe(1);
    };
    const expectForgotten = async () => {
      expect(await choicesAbout(list)).toEqual([]);
      expect(await matches()).toBe(0);
    };

    // The list: leaving it and being removed from it are the same delete.
    await countIt();
    await leaveList(list, ben);
    await expectForgotten();
    await addToList(list, ben);
    await expectForgotten();
    expect(await countedBy(ben)).toEqual([]);

    // The circle: leaving, then being removed.
    await countIt();
    await ok(leave(ben));
    await expectForgotten();
    expect(await countedBy(ben)).toEqual([]);
    await ok(join(ben, hash));
    await expectForgotten();
    await countIt();
    await ok(remove(ana, await memberIdOf(ben)));
    await expectForgotten();
    await ok(join(ben, hash));
    await expectForgotten();

    await countIt();
    await ok(admin.from('watchlists').delete().eq('id', list));
    await expectForgotten();

    const last = await makeList([ben], target);
    await ok(setCounts(ben, last, true));
    expect(await matches()).toBe(1);
    expect(await deleteAccount(ben)).toBeNull();
    expect(await matches()).toBe(0);
    expect(await choicesAbout(last)).toEqual([]);
  }, 60_000);

  it('keeps the choices of those who stay when a list is passed on', async () => {
    const [owner, ben, cat, dan] = await makeUsers(4);
    const { id } = await makeCircle(owner, ben, cat, dan);
    const rows = (await memberRows(id))!.map((row) => row.id);
    const target = await makeMovie();
    await want(dan, target);
    const list = await makeList([owner, ben, cat], target);
    for (const user of [owner, ben, cat]) await ok(setCounts(user, list, true));

    expect(await deleteAccount(owner)).toBeNull();
    expect(await ok(admin.from('watchlists').select('owner_user_id').eq('id', list)))
      .toEqual([{ owner_user_id: ben.id }]);
    expect(await choicesAbout(list)).toHaveLength(2);
    expect(await countedBy(ben)).toEqual([list]);
    expect(await countedBy(cat)).toEqual([list]);
    expect(await sharedBy(dan)).toEqual({ [target]: [rows[1], rows[2]] });
  }, 60_000);

  it('refuses lists that are not theirs to count, with one answer', async () => {
    const [ana, ben, pending, loner] = await makeUsers(4);
    await makeCircle(ana, ben, pending);
    const target = await makeMovie();
    await want(ana, target);
    const personal = (await ok(admin.rpc('ensure_personal_watchlist_for_user', { target_user_id: ben.id })))!;
    const list = await makeList([ben, loner], target);
    await addToList(list, pending, null);

    const refused = await Promise.all([
      setCounts(ana, list, true), setCounts(ana, randomUUID(), true), setCounts(ana, null as never, true),
      setCounts(ana, personal, true), setCounts(ben, personal, true), setCounts(ben, personal, false),
      setCounts(pending, list, true), setCounts(loner, list, true),
    ]);
    expect(new Set(refused.map(({ error }) => `${error?.code} ${error?.message}`)))
      .toEqual(new Set([`${DENIED} Friends circle access denied.`]));
    expect(await refusal(setCounts(ben, list, null as never))).toBe(INVALID);
    expect(await choicesAbout(list)).toEqual([]);

    // A choice stored for someone whose membership is pending still doesn't count.
    const membership = (await ok(admin.from('watchlist_memberships').select('id')
      .eq('watchlist_id', list).eq('user_id', pending.id).single()))!.id;
    await ok(admin.from('friend_circle_counted_lists')
      .insert({ member_id: await memberIdOf(pending), membership_id: membership, watchlist_id: list }));
    expect(await sharedBy(ana)).toEqual({});
    expect(await sharedBy(pending)).toEqual({});
    expect(await countedBy(pending)).toEqual([]);
  }, 60_000);

  it('gives nobody a way to read or change the choices of others', async () => {
    const [ana, ben] = await makeUsers(2);
    await makeCircle(ana, ben);
    const target = await makeMovie();
    await want(ana, target);
    // Ana owns the list, so they may update its memberships.
    const list = await makeList([ana, ben], target);
    const other = await makeList([ana], target);
    await ok(setCounts(ben, list, true));
    const [choice] = await choicesAbout(list);
    const anon = createClient<Database>(url, anonKey, options);

    for (const client of [ana.client, ben.client, anon]) {
      const table = () => client.from('friend_circle_counted_lists');
      expect(await refusal(table().select('watchlist_id'))).toBe(DENIED);
      expect(await refusal(table().insert(choice))).toBe(DENIED);
      expect(await refusal(table().update({ watchlist_id: other }).eq('watchlist_id', list))).toBe(DENIED);
      expect(await refusal(table().delete().eq('watchlist_id', list))).toBe(DENIED);
    }
    for (const client of [anon, admin]) {
      expect(await refusal(setCounts({ id: '', client }, list, true))).toBe(DENIED);
      expect(await refusal(client.rpc('current_friend_circle_counted_list_ids'))).toBe(DENIED);
    }
    expect(await countedBy(ana)).toEqual([]);
    expect(await choicesAbout(list)).toEqual([choice]);

    // Changing a membership's id must not fail, because that would tell Ana that Ben counts the list.
    const memberships = () => ana.client.from('watchlist_memberships');
    const id = randomUUID();
    await ok(memberships().update({ id }).eq('id', choice.membership_id));
    expect(await countedBy(ben)).toEqual([list]);
    // Pointing it at another list doesn't make Ben count that one.
    await ok(memberships().update({ watchlist_id: other }).eq('id', id));
    expect(await countedBy(ben)).toEqual([]);
    expect(await sharedBy(ben)).toEqual({});
    expect(await sharedBy(ana)).toEqual({});
  }, 60_000);

  describe.skipIf(!hasPsql)('at the same moment', () => {
    /** Ana and Ben in a circle, and a list that Ben is on. */
    async function setUp() {
      const [ana, ben] = await makeUsers(2);
      await makeCircle(ana, ben);
      const target = await makeMovie();
      await want(ana, target);
      return { ana, ben, list: await makeList([ana, ben], target) };
    }

    it.each([
      ['they leave the circle', (ben: User) => actingAs(ben, 'public.leave_friend_circle()')],
      ['their account is deleted', (ben: User) => `delete from auth.users where id = '${ben.id}'`],
    ])('refuses a choice that waited while %s', async (_what, statement) => {
      const { ana, ben, list } = await setUp();
      const open = await openTransaction(statement(ben));
      const choosing = start(setCounts(ben, list, true));
      await open.blocks();
      await open.commit();
      expect(await refusal(choosing)).toBe(DENIED);
      expect(await choicesAbout(list)).toEqual([]);
      expect(await sharedBy(ana)).toEqual({});
    }, 60_000);

    it.each([
      ['they leave the list', (list: string, ben: User) =>
        `delete from public.watchlist_memberships where watchlist_id = '${list}' and user_id = '${ben.id}'`],
      ['the list is deleted', (list: string) => `delete from public.watchlists where id = '${list}'`],
    ])('never makes a choice wait while %s, and leaves none behind', async (_what, statement) => {
      const { ana, ben, list } = await setUp();
      const open = await openTransaction(statement(list, ben));
      expect(await refusal(setCounts(ben, list, true))).toBe('55P03');
      await open.commit();
      expect(await refusal(setCounts(ben, list, true))).toBe(DENIED);
      expect(await choicesAbout(list)).toEqual([]);
      expect(await sharedBy(ana)).toEqual({});
    }, 60_000);

    it.each(['leaving the circle', 'leaving the list', 'deleting the list', 'deleting the account'])(
      'clears a choice made just before %s', async (how) => {
        const { ana, ben, list } = await setUp();
        const open = await openTransaction(actingAs(ben, `public.set_friend_circle_list_counts('${list}', true)`));
        const going = start<unknown>({
          'leaving the circle': () => ok(leave(ben)),
          'leaving the list': () => leaveList(list, ben),
          'deleting the list': () => ok(admin.from('watchlists').delete().eq('id', list)),
          'deleting the account': () => deleteAccount(ben),
        }[how]!());
        await open.blocks();
        await open.commit();
        expect(await going).toBe(how === 'leaving the circle' ? true : null);
        expect(await choicesAbout(list)).toEqual([]);
        expect(await sharedBy(ana)).toEqual({});
      }, 60_000);

    it('takes the same choice twice', async () => {
      const { ben, list } = await setUp();
      const open = await openTransaction(actingAs(ben, `public.set_friend_circle_list_counts('${list}', true)`));
      const again = start(setCounts(ben, list, true));
      await open.blocks();
      await open.commit();
      await ok(again);
      expect(await countedBy(ben)).toEqual([list]);
    }, 60_000);
  });
});

// Naming the circle (MOV-690), for people in one. Several circles are at the end.

const rotateIn = (user: User, target_circle_id: string, new_token_hash: string | null) =>
  user.client.rpc('rotate_named_friend_circle_invite_link', { new_token_hash, target_circle_id });
const removeIn = (user: User, target_circle_id: string, target_member_id: string) =>
  user.client.rpc('remove_named_friend_circle_member', { target_circle_id, target_member_id });
const leaveNamed = (user: User, target_circle_id: string) =>
  user.client.rpc('leave_named_friend_circle', { target_circle_id });
const setCountsIn = (user: User, target_circle_id: string, target_watchlist_id: string, counts: boolean) =>
  user.client.rpc('set_named_friend_circle_list_counts', { counts, target_circle_id, target_watchlist_id });
const countedIn = (user: User, target_circle_id: string) =>
  user.client.rpc('named_friend_circle_counted_list_ids', { target_circle_id });

/** Everything stored about a circle. */
async function circleState(circleId: string) {
  const members = (await memberRows(circleId))!;
  const links = await ok(admin.from('friend_circle_invite_links').select()
    .eq('circle_id', circleId).order('created_at').order('id'));
  const counted = await ok(admin.from('friend_circle_counted_lists').select()
    .in('member_id', members.map((row) => row.id)).order('membership_id'));
  return { counted, links, members };
}

describe('naming the circle — real database', () => {
  it('gives someone in one circle what the functions without a circle give', async () => {
    const [ana, ben, cat] = await makeUsers(3);
    const { id } = await makeCircle(ana, ben, cat);
    const [, b, c] = (await memberRows(id))!.map((row) => row.id);
    const [known, news, unmatched] = await Promise.all([makeMovie(), makeMovie(), makeMovie()]);
    const list = await makeList([ana, ben], known);
    await want(ana, news, unmatched);
    await want(cat, news);
    expect(await ok(ana.client.rpc('current_friend_circle_ids'))).toEqual([id]);

    // Turned on by one and off by the other, both ways, and read by both.
    await ok(setCounts(ben, list, true));
    await ok(setCountsIn(ana, id, list, true));
    await ok(setCountsIn(ana, id, list, true));
    expect(await countedBy(ana)).toEqual([list]);
    expect(await ok(countedIn(ana, id))).toEqual([list]);
    expect(await ok(countedIn(cat, id))).toEqual([]);
    for (const user of [ana, ben, cat]) {
      const old = (await ok(user.client.rpc('friend_circle_shared_movies').order('movie_id')))!;
      expect(await ok(user.client.rpc('all_friend_circles_shared_movies').order('movie_id')))
        .toEqual(old.map((row) => ({ circle_id: id, ...row })));
    }
    expect(await ok(ana.client.rpc('all_friend_circles_shared_movies').order('movie_id'))).toEqual([
      { already_known: true, circle_id: id, member_ids: [b], movie_id: known },
      { already_known: false, circle_id: id, member_ids: [c], movie_id: news },
    ].sort((one, two) => one.movie_id - two.movie_id));
    await ok(setCountsIn(ana, id, list, false));
    expect(await countedBy(ana)).toEqual([]);

    // The link: replaced, refused when malformed, revoked.
    const hash = newHash();
    const expires = await ok(rotateIn(ana, id, hash));
    const live = () => ok(admin.from('friend_circle_invite_links')
      .select('token_hash, expires_at').eq('circle_id', id).is('revoked_at', null));
    expect(await live()).toEqual([{ expires_at: expires, token_hash: hash }]);
    expect(await refusal(rotateIn(ana, id, 'not-a-hash'))).toBe(INVALID);
    expect(await live()).toHaveLength(1);

    expect(await ok(removeIn(ana, id, randomUUID()))).toBe(false);
    expect(await ok(removeIn(ana, id, c))).toBe(true);
    expect(await ok(join(cat, hash))).toMatchObject([{ joined: true }]);
    expect(await ok(rotateIn(ana, id, null))).toBeNull();
    expect(await live()).toEqual([]);

    await ok(leaveNamed(ana, id));
    expect(await memberIds(id)).toEqual([ben.id, cat.id]);
    expect(await ok(ana.client.rpc('current_friend_circle_ids'))).toEqual([]);
    expect(await ok(ana.client.rpc('all_friend_circles_shared_movies'))).toEqual([]);
    // The next in charge, and a circle that ends with its last person.
    await ok(rotateIn(ben, id, newHash()));
    await ok(leaveNamed(ben, id));
    await ok(leaveNamed(cat, id));
    await expectCircle(id, false);
  }, 60_000);

  it('refuses a circle they are not in as one that does not exist, and changes nothing', async () => {
    const [ana, ben, cat, loner] = await makeUsers(4);
    const { id } = await makeCircle(ana, ben);
    const own = await makeCircle(cat);
    const target = await memberIdOf(ben);
    // Cat is on this list, and Ben counts it in the other circle.
    const list = await makeList([ben, cat]);
    await ok(setCounts(ben, list, true));
    const before = [await circleState(id), await circleState(own.id)];

    const calls = [
      (user: User, circle: string) => rotateIn(user, circle, newHash()),
      (user: User, circle: string) => rotateIn(user, circle, null),
      (user: User, circle: string) => removeIn(user, circle, target),
      leaveNamed,
      (user: User, circle: string) => setCountsIn(user, circle, list, true),
      (user: User, circle: string) => setCountsIn(user, circle, list, false),
      countedIn,
    ];
    const answers = new Set<string>();
    for (const call of calls) {
      for (const user of [cat, loner]) {
        for (const circle of [id, randomUUID(), null as never]) {
          const { data, error, status } = await call(user, circle);
          answers.add(JSON.stringify({ data, error, status }));
        }
      }
    }
    expect([...answers]).toHaveLength(1);
    expect([...answers][0]).toContain(`"${DENIED}"`);
    expect([await circleState(id), await circleState(own.id)]).toEqual(before);
  }, 60_000);

  it('lets only the person in charge replace the link or remove someone', async () => {
    const [ana, ben, cat] = await makeUsers(3);
    const { id } = await makeCircle(ana, ben, cat);
    const target = await memberIdOf(cat);
    const before = await circleState(id);
    for (const user of [ben, cat]) {
      expect(await refusal(rotateIn(user, id, newHash()))).toBe(DENIED);
      expect(await refusal(rotateIn(user, id, null))).toBe(DENIED);
      expect(await refusal(removeIn(user, id, target))).toBe(DENIED);
    }
    // Someone in another circle can't be removed through this one.
    const [dan] = await makeUsers(1);
    const other = await makeCircle(dan);
    expect(await ok(removeIn(ana, id, await memberIdOf(dan)))).toBe(false);
    expect(await memberIds(other.id)).toEqual([dan.id]);
    expect(await circleState(id)).toEqual(before);
  }, 60_000);

  it('needs a person and a circle, and keeps the helpers private', async () => {
    const [ana] = await makeUsers(1);
    const { id } = await makeCircle(ana);
    const anon = createClient<Database>(url, anonKey, options);
    for (const client of [anon, admin]) {
      const caller = { id: '', client };
      expect(await refusal(rotateIn(caller, id, null))).toBe(DENIED);
      expect(await refusal(removeIn(caller, id, randomUUID()))).toBe(DENIED);
      expect(await refusal(leaveNamed(caller, id))).toBe(DENIED);
      expect(await refusal(setCountsIn(caller, id, randomUUID(), true))).toBe(DENIED);
      expect(await refusal(countedIn(caller, id))).toBe(DENIED);
      expect(await refusal(client.rpc('current_friend_circle_ids'))).toBe(DENIED);
      expect(await refusal(client.rpc('all_friend_circles_shared_movies'))).toBe(DENIED);
    }
    for (const [helper, args] of [
      ['lock_named_friend_circle_in_charge', { target_circle_id: id }],
      ['delete_own_friend_circle_member', { target_circle_id: id }],
      ['own_friend_circle_counted_list_ids', { target_circle_id: id }],
      ['shared_movies_in_friend_circles', { circle_ids: [id] }],
    ] as const) {
      expect(await refusal(ana.client.rpc(helper as never, args as never))).toBe(DENIED);
    }
    // A call that lost its circle fails. It never acts on the first circle instead.
    expect(await refusal(leaveNamed(ana, undefined as never))).toBe('PGRST202');
    expect(await circleOf(ana)).toBe(id);
  }, 60_000);

  describe.skipIf(!hasPsql)('at the same moment', () => {
    it('never waits for a circle they are not in', async () => {
      const [ana, cat] = await makeUsers(2);
      const { id } = await makeCircle(ana);
      await makeCircle(cat);
      const list = await makeList([cat]);
      const open = await openTransaction(`select 1 from public.friend_circles where id = '${id}' for update`);
      // Waiting here would time the test out, because the lock is still held.
      expect(await refusal(rotateIn(cat, id, null))).toBe(DENIED);
      expect(await refusal(leaveNamed(cat, id))).toBe(DENIED);
      expect(await refusal(setCountsIn(cat, id, list, true))).toBe(DENIED);
      await open.commit();
    }, 60_000);

    it.each([
      ['leaving again', (user: User, id: string) => refusal(leaveNamed(user, id)), DENIED],
      ['leaving the first circle', (user: User) => ok(leave(user)), false],
      ['replacing the link', (user: User, id: string) => refusal(rotateIn(user, id, newHash())), DENIED],
      ['counting a list', (user: User, id: string, list: string) => refusal(setCountsIn(user, id, list, true)), DENIED],
    ])('changes nothing by %s for someone who left while they waited', async (_what, call, answer) => {
      const [ana, ben] = await makeUsers(2);
      const { id } = await makeCircle(ana, ben);
      const list = await makeList([ana]);
      const open = await openTransaction(actingAs(ana, `public.leave_named_friend_circle('${id}')`));
      const before = await circleState(id);
      const waiting = start<unknown>(call(ana, id, list));
      await open.blocks();
      await open.commit();
      expect(await waiting).toBe(answer);
      expect(await circleState(id)).toEqual({ ...before, members: before.members.slice(1) });
    }, 60_000);
  });
});

// Movie plans (MOV-643).

type Friend = User & { memberId: string };
type NewTime = Database['public']['Functions']['add_friend_plan_times']['Args']['new_times'][number];

const TOO_MANY = 'MC003';
const PICKED = 'MC004';
const NOT_PICKED = 'MC005';
const TRY_AGAIN = '55P03';

let movie: number;

/** New people in one circle, who joined in this order. The first is in charge. */
async function makeFriends(count: number): Promise<Friend[]> {
  const people = await makeUsers(count);
  await makeCircle(people[0], ...people.slice(1));
  return Promise.all(people.map(async (person) => ({ ...person, memberId: await memberIdOf(person) })));
}

const at = (starts_at_local: string, more: Partial<NewTime> = {}): NewTime =>
  ({ theater_name: 'Malco Downtown', starts_at_local, time_zone: 'America/Chicago', ...more });
const FRIDAY = at('2027-01-01T19:00');
const SATURDAY = at('2027-01-02T14:10');

const startPlan = (user: User, asked: Friend[], times: NewTime[] = [FRIDAY, SATURDAY], id = randomUUID()) =>
  user.client.rpc('start_friend_plan', {
    asked_member_ids: asked.map((person) => person.memberId),
    new_plan_id: id,
    new_times: times,
    target_movie_id: movie,
  });
const addTimes = (user: User, plan: string, new_times: NewTime[]) =>
  user.client.rpc('add_friend_plan_times', { new_times, target_plan_id: plan });
const answer = (user: User, plan: string, marked_time_ids: string[], not_this_time = false) =>
  user.client.rpc('answer_friend_plan', { marked_time_ids, not_this_time, target_plan_id: plan });
const pick = (user: User, plan: string, time: string) =>
  user.client.rpc('pick_friend_plan_time', { target_plan_id: plan, target_time_id: time });
const setGoing = (user: User, plan: string, time: string, is_going: boolean) =>
  user.client.rpc('set_friend_plan_going', { is_going, target_plan_id: plan, target_time_id: time });
const cancel = (user: User, plan: string) =>
  user.client.rpc('cancel_friend_plan', { target_plan_id: plan });

async function makePlan(starter: Friend, ...asked: Friend[]) {
  const plan = randomUUID();
  const [friday, saturday] = (await ok(startPlan(starter, asked, undefined, plan)))!;
  return { plan, friday, saturday };
}

/** Everything stored about a plan, with people as positions in the list given. */
async function stateOf(plan: string, people: Friend[]) {
  const nameOf = (id: string | null) => people.findIndex((person) => person.memberId === id);
  const row = await ok(admin.from('friend_plans').select().eq('id', plan).maybeSingle());
  const inPlan = (await ok(admin.from('friend_plan_people').select().eq('plan_id', plan)))!;
  const marks = (await ok(admin.from('friend_plan_marks').select().eq('plan_id', plan)))!;
  const times = (await ok(admin.from('friend_plan_times').select().eq('plan_id', plan)))!;
  const markedBy = (time: string) => marks
    .filter((mark) => mark.time_id === time).map((mark) => nameOf(mark.member_id)).sort();
  const listed = inPlan.map((person) => ({ ...person, who: nameOf(person.member_id) }))
    .sort((a, b) => a.who - b.who);
  return {
    answers: Object.fromEntries(listed.map((person) => [person.who, person.answer])),
    going: listed.filter((person) => person.going).map((person) => person.who),
    markedBy,
    picked: row?.picked_time_id ?? null,
    row,
    starter: row?.started_by ? nameOf(row.started_by) : null,
    times,
  };
}

const TABLES = ['friend_plans', 'friend_plan_people', 'friend_plan_times', 'friend_plan_marks'] as const;

/** How many rows of a plan a client can read, table by table. */
async function readable(client: Client, plan: string) {
  const counts = [];
  for (const table of TABLES) {
    const column = table === 'friend_plans' ? 'id' : 'plan_id';
    counts.push((await ok(client.from(table).select('*').eq(column as 'id', plan)))!.length);
  }
  return counts;
}

describe('movie plans — real database', () => {
  beforeAll(async () => {
    movie = await makeMovie();
  });

  it('starts a plan with people in the circle only, and once however often it is sent', async () => {
    const people = await makeFriends(3);
    const [ana, ben, cat] = people;
    const [outsider] = await makeFriends(1);
    const loner = { ...await makeUser(), memberId: '' };
    const plan = randomUUID();

    for (const asked of [[], [ana], [outsider], [ben, outsider], [{ ...ben, memberId: randomUUID() }]]) {
      expect(await refusal(startPlan(ana, asked, undefined, plan))).toBe(INVALID);
    }
    expect(await refusal(startPlan(ana, [ben], [], plan))).toBe(INVALID);
    expect(await refusal(startPlan(loner, [ben], undefined, plan))).toBe(DENIED);
    expect(await refusal(ana.client.rpc('start_friend_plan', {
      asked_member_ids: [ben.memberId], new_plan_id: plan, new_times: [FRIDAY], target_movie_id: -1,
    }))).toBe(INVALID);
    expect((await stateOf(plan, people)).row).toBeNull();

    const ids = await ok(startPlan(ana, [ben, ben, ana], undefined, plan));
    expect(ids).toHaveLength(2);
    expect(await ok(startPlan(ana, [ben], undefined, plan))).toEqual(ids);
    const state = await stateOf(plan, people);
    expect(state).toMatchObject({ answers: { 0: 'none', 1: 'none' }, going: [], picked: null, starter: 0 });
    expect(state.times).toHaveLength(2);
    // Nobody else can use its id, whether or not they are in it.
    for (const user of [ben, cat]) expect(await refusal(startPlan(user, [ana], undefined, plan))).toBe(DENIED);
  }, 60_000);

  it('finds the same plan again when the people asked have left since', async () => {
    const people = await makeFriends(3);
    const [ana, ben, cat] = people;
    const plan = randomUUID();
    const ids = await ok(startPlan(ana, [ben], undefined, plan));
    await ok(leave(ben));
    expect(await ok(startPlan(ana, [ben], undefined, plan))).toEqual(ids);
    expect(await stateOf(plan, people)).toMatchObject({ answers: { 0: 'none' }, starter: 0 });

    // A new plan can't ask someone who has left, nor can they go on with the old one.
    expect(await refusal(startPlan(ana, [ben]))).toBe(INVALID);
    expect(await refusal(startPlan(ana, [ben, cat]))).toBe(INVALID);
    expect(await refusal(startPlan(ben, [ana], undefined, plan))).toBe(DENIED);
    // The id of a plan in another circle is taken, and that is all it says.
    const [dan, eve] = await makeFriends(2);
    expect(await refusal(startPlan(dan, [eve], undefined, plan))).toBe(DENIED);
  }, 60_000);

  it('keeps a time once, tidies it, and refuses bad ones', async () => {
    const people = await makeFriends(2);
    const [ana, ben] = people;
    const { plan, friday } = await makePlan(ana, ben);
    const imax = at('2027-01-01T19:00', { format: 'IMAX' });

    const added = await ok(addTimes(ben, plan, [
      at('2027-01-01T19:00', { theater_name: '  malco   DOWNTOWN ', city: 'Memphis', format: ' ' }),
      imax, imax, at('2027-01-01T19:00', { theater_name: 'Paradiso' }),
    ]));
    expect(added![0]).toBe(friday);
    expect(added![2]).toBe(added![1]);
    const { times } = await stateOf(plan, people);
    expect(times).toHaveLength(4);
    expect(times.find((time) => time.id === friday)).toMatchObject({
      booking_url: null, city: null, format: null, source: null, starts_at_local: '2027-01-01T19:00:00',
      theater_name: 'Malco Downtown', tickets_url: null, time_zone: 'America/Chicago',
    });

    for (const bad of [
      at('2027-02-30T19:00'), at('2027-01-01'), at('2027-01-01T19:00-06:00'), at('2027-01-01T19:00Z'), at(''),
      at('2027-01-01T19:00', { theater_name: ' ' }), at('2027-01-01T19:00', { theater_name: 'x'.repeat(121) }),
      at('2027-01-01T19:00', { city: 'x'.repeat(81) }), at('2027-01-01T19:00', { format: 'x'.repeat(81) }),
      at('2027-01-01T19:00', { time_zone: 'America/Nowhere' }), at('2027-01-01T19:00', { time_zone: 'ABC5' }),
      { ...FRIDAY, booking_url: 'https://example.com' }, { ...FRIDAY, source: 'amc' }, { ...FRIDAY, auditorium: '11' }, null, 'soon',
    ]) {
      expect(await refusal(addTimes(ben, plan, [bad as NewTime])), JSON.stringify(bad)).toBe(INVALID);
    }
    for (const bad of [[], {}, null]) expect(await refusal(addTimes(ben, plan, bad as never))).toBe(INVALID);

    // 50 at most, and a request that goes over adds none of its times.
    const many = Array.from({ length: 47 }, (_, minute) => at(`2027-01-03T10:${String(minute).padStart(2, '0')}`));
    expect(await refusal(addTimes(ben, plan, many))).toBe(TOO_MANY);
    expect((await stateOf(plan, people)).times).toHaveLength(4);
    await ok(addTimes(ben, plan, many.slice(1)));
    await ok(addTimes(ben, plan, [FRIDAY]));
    expect(await refusal(addTimes(ben, plan, [many[0]]))).toBe(TOO_MANY);
  }, 60_000);

  it('takes links from the server only, and never without a source', async () => {
    const [ana, ben] = await makeFriends(2);
    const { friday } = await makePlan(ana, ben);
    const save = (values: { booking_url?: string; source?: string; tickets_url?: string }, client = admin) =>
      client.from('friend_plan_times').update(values).eq('id', friday);

    expect(await refusal(save({ booking_url: 'https://example.com', source: 'amc' }, ana.client))).toBe(DENIED);
    expect(await refusal(save({ booking_url: 'https://example.com' }))).toBe('23514');
    expect(await refusal(save({ source: 'amc', tickets_url: 'javascript:alert(1)' }))).toBe('23514');
    await ok(save({ booking_url: 'https://example.com', source: 'amc' }));
  }, 60_000);

  it('takes the auditorium of a time from the server only, and never without a source', async () => {
    const people = await makeFriends(2);
    const [ana, ben] = people;
    const { plan, friday } = await makePlan(ana, ben);
    const save = (values: { auditorium: string | null; source?: string }, client = admin) =>
      client.from('friend_plan_times').update(values).eq('id', friday);
    const stored = async () => (await stateOf(plan, people)).times.find((time) => time.id === friday)!.auditorium;

    for (const { client } of [ana, ben]) {
      expect(await refusal(save({ auditorium: '11', source: 'amc' }, client))).toBe(DENIED);
    }
    for (const bad of [{ auditorium: '11' }, { auditorium: '', source: 'amc' }, { auditorium: 'x'.repeat(41), source: 'amc' }]) {
      expect(await refusal(save(bad))).toBe('23514');
    }
    expect(await stored()).toBeNull();

    await ok(save({ auditorium: 'Auditorium 11', source: 'amc' }));
    // The people in the plan can read it, and adding the same time again keeps it.
    expect(await ok(ben.client.from('friend_plan_times').select('auditorium').eq('id', friday)))
      .toEqual([{ auditorium: 'Auditorium 11' }]);
    expect(await ok(addTimes(ben, plan, [FRIDAY]))).toEqual([friday]);
    await ok(pick(ana, plan, friday));
    expect(await stored()).toBe('Auditorium 11');
  }, 60_000);

  it('replaces an answer as a whole', async () => {
    const people = await makeFriends(3);
    const [ana, ben, cat] = people;
    const { plan, friday, saturday } = await makePlan(ana, ben, cat);
    const other = await makePlan(ana, ben);

    for (let repeat = 0; repeat < 2; repeat += 1) await ok(answer(ben, plan, [friday, saturday, friday]));
    await ok(answer(cat, plan, [friday]));
    let state = await stateOf(plan, people);
    expect(state.answers).toEqual({ 0: 'none', 1: 'times', 2: 'times' });
    expect([state.markedBy(friday), state.markedBy(saturday)]).toEqual([[1, 2], [1]]);

    // Refused as a whole: a time of another plan, or both answers at once.
    expect(await refusal(answer(ben, plan, [saturday, other.friday]))).toBe(INVALID);
    expect(await refusal(answer(ben, plan, [randomUUID()]))).toBe(INVALID);
    expect(await refusal(answer(ben, plan, [friday], true))).toBe(INVALID);
    expect(await refusal(answer(ben, plan, [], null as never))).toBe(INVALID);
    expect((await stateOf(plan, people)).markedBy(friday)).toEqual([1, 2]);

    await ok(answer(ben, plan, [], true));
    await ok(answer(cat, plan, []));
    state = await stateOf(plan, people);
    expect(state.answers).toEqual({ 0: 'none', 1: 'not_this_time', 2: 'none' });
    expect([state.markedBy(friday), state.markedBy(saturday)]).toEqual([[], []]);
    await ok(answer(ben, plan, [saturday]));
    expect((await stateOf(plan, people)).answers[1]).toBe('times');
  }, 60_000);

  it('picks with exactly those who marked the time, and starts again when it changes', async () => {
    const people = await makeFriends(4);
    const [ana, ben, cat, dan] = people;
    const { plan, friday, saturday } = await makePlan(ana, ben, cat, dan);
    await ok(answer(ana, plan, [saturday]));
    await ok(answer(ben, plan, [friday, saturday]));
    await ok(answer(cat, plan, [friday]));
    await ok(answer(dan, plan, [], true));
    const going = async () => (await stateOf(plan, people)).going;

    expect(await refusal(setGoing(ben, plan, friday, true))).toBe(NOT_PICKED);
    expect(await refusal(pick(ana, plan, randomUUID()))).toBe(INVALID);
    expect(await refusal(pick(ana, plan, null as never))).toBe(INVALID);
    await ok(pick(ana, plan, friday));
    expect(await stateOf(plan, people)).toMatchObject({ going: [1, 2], picked: friday });

    // Marks are closed. Going isn't, whatever the person answered.
    for (const user of [ben, dan]) expect(await refusal(answer(user, plan, [saturday]))).toBe(PICKED);
    await ok(setGoing(ben, plan, friday, false));
    await ok(setGoing(dan, plan, friday, true));
    expect(await refusal(setGoing(ben, plan, friday, null as never))).toBe(INVALID);
    expect(await going()).toEqual([2, 3]);
    await ok(pick(ana, plan, friday));
    expect(await going()).toEqual([2, 3]);

    await ok(pick(ana, plan, saturday));
    expect(await going()).toEqual([0, 1]);
    // Someone who still sees Friday doesn't answer for Saturday.
    expect(await refusal(setGoing(cat, plan, friday, true))).toBe(NOT_PICKED);
    const [late] = (await ok(addTimes(cat, plan, [at('2027-01-03T20:00')])))!;
    await ok(pick(ana, plan, late));
    expect(await going()).toEqual([]);
    await ok(pick(ana, plan, friday));
    expect(await going()).toEqual([1, 2]);
  }, 60_000);

  it('lets only people in the plan see it, and only its starter manage it', async () => {
    const people = await makeFriends(3);
    const [ana, ben, cat] = people;
    const [outsider] = await makeFriends(1);
    const anon = { ...ana, client: createClient<Database>(url, anonKey, options) };
    // Ana is in charge of the circle, and not asked.
    const { plan, friday } = await makePlan(ben, cat);
    await ok(answer(cat, plan, [friday]));

    for (const user of [ben, cat]) expect(await readable(user.client, plan)).toEqual([1, 2, 2, 1]);
    for (const user of [ana, outsider]) expect(await readable(user.client, plan)).toEqual([0, 0, 0, 0]);

    // The same refusal for a plan that isn't there.
    for (const [user, id] of [[ana, plan], [outsider, plan], [ben, randomUUID()], [anon, plan]] as const) {
      for (const call of [
        addTimes(user, id, [SATURDAY]), answer(user, id, [friday]), pick(user, id, friday),
        setGoing(user, id, friday, true), cancel(user, id),
      ]) expect(await refusal(call)).toBe(DENIED);
    }
    for (const call of [pick(cat, plan, friday), cancel(cat, plan)]) expect(await refusal(call)).toBe(DENIED);
    expect(await refusal(startPlan(anon, [ben]))).toBe(DENIED);
    expect(await refusal(startPlan({ ...ana, client: admin }, [ben]))).toBe(DENIED);

    for (const table of TABLES) {
      const column = table === 'friend_plans' ? 'id' : 'plan_id';
      expect(await refusal(anon.client.from(table).select('*'))).toBe(DENIED);
      expect(await refusal(ben.client.from(table).insert({} as never))).toBe(DENIED);
      expect(await refusal(ben.client.from(table).update({ [column]: plan } as never).eq(column as 'id', plan)))
        .toBe(DENIED);
      expect(await refusal(ben.client.from(table).delete().eq(column as 'id', plan))).toBe(DENIED);
    }
    for (const [helper, args] of [
      ['lock_friend_plan', { target_plan_id: plan, to_manage: false }],
      ['insert_friend_plan_times', { new_times: [SATURDAY], target_plan_id: plan }],
    ] as const) expect(await refusal(ben.client.rpc(helper as never, args as never))).toBe(DENIED);
    expect(await stateOf(plan, people)).toMatchObject({ answers: { 1: 'none', 2: 'times' }, picked: null });

    await ok(cancel(ben, plan));
    const gone = await stateOf(plan, people);
    expect([gone.row, gone.times, gone.answers]).toEqual([null, [], {}]);
    expect(await refusal(cancel(ben, plan))).toBe(DENIED);
  }, 60_000);

  it.each(['leaves', 'is removed', 'deletes their account'])('clears someone who %s from every plan', async (how) => {
    const people = await makeFriends(3);
    const [ana, ben, cat] = people;
    const started = await makePlan(ben, cat);
    const asked = await makePlan(ana, ben, cat);
    await ok(addTimes(ben, asked.plan, [at('2027-01-03T20:00')]));
    for (const { plan, friday } of [started, asked]) {
      for (const user of [ben, cat]) await ok(answer(user, plan, [friday]));
    }
    await ok(pick(ben, started.plan, started.friday));

    if (how === 'leaves') await ok(leave(ben));
    else if (how === 'is removed') {
      expect(await ok(remove(ana, ben.memberId))).toBe(true);
    } else expect(await deleteAccount(ben)).toBeNull();

    const kept = await stateOf(started.plan, people);
    expect(kept).toMatchObject({ answers: { 2: 'times' }, going: [2], picked: started.friday, starter: null });
    const other = await stateOf(asked.plan, people);
    expect(other).toMatchObject({ answers: { 0: 'none', 2: 'times' }, starter: 0 });
    expect(other.markedBy(asked.friday)).toEqual([2]);
    expect(other.times).toHaveLength(3);
    if (how !== 'deletes their account') expect(await readable(ben.client, started.plan)).toEqual([0, 0, 0, 0]);

    // Ana, in charge, now sees and manages the plan Ben started. Cat still doesn't.
    expect(await readable(ana.client, started.plan)).toEqual([1, 1, 2, 1]);
    expect(await refusal(pick(cat, started.plan, started.saturday))).toBe(DENIED);
    expect(await refusal(setGoing(ana, started.plan, started.friday, true))).toBe(DENIED);
    await ok(pick(ana, started.plan, started.saturday));
    expect((await stateOf(started.plan, people)).going).toEqual([]);
    await ok(cancel(ana, started.plan));
    expect((await stateOf(started.plan, people)).row).toBeNull();

    // A circle that ends takes its plans with it.
    await ok(leave(ana));
    await ok(leave(cat));
    const ended = await stateOf(asked.plan, people);
    expect([ended.row, ended.times]).toEqual([null, []]);
  }, 60_000);

  describe.skipIf(!hasPsql)('at the same moment', () => {
    it('counts a mark made just before the pick, and refuses one made just after', async () => {
      const people = await makeFriends(3);
      const [ana, ben, cat] = people;
      const { plan, friday } = await makePlan(ana, ben, cat);
      const marking = await openTransaction(actingAs(ben, `public.answer_friend_plan('${plan}', '{${friday}}', false)`));
      const picking = start(pick(ana, plan, friday));
      await marking.blocks();
      await marking.commit();
      await ok(picking);
      expect((await stateOf(plan, people)).going).toEqual([1]);

      const second = await makePlan(ana, ben, cat);
      const open = await openTransaction(actingAs(ana, `public.pick_friend_plan_time('${second.plan}', '${second.friday}')`));
      const late = start(answer(cat, second.plan, [second.friday]));
      await open.blocks();
      await open.commit();
      expect(await refusal(late)).toBe(PICKED);
      expect(await stateOf(second.plan, people)).toMatchObject({ answers: { 2: 'none' }, going: [] });
    }, 60_000);

    it('makes one plan of the same request sent twice at once', async () => {
      const people = await makeFriends(2);
      const [ana, ben] = people;
      const plan = randomUUID();
      const open = await openTransaction(actingAs(ana, `public.start_friend_plan('${plan}', ${movie}, '{${ben.memberId}}',
        '${JSON.stringify([FRIDAY, SATURDAY])}')`));
      const again = start(startPlan(ana, [ben], undefined, plan));
      await open.blocks();
      await open.commit();
      const { times } = await stateOf(plan, people);
      expect(times).toHaveLength(2);
      expect((await ok(again))!.sort()).toEqual(times.map((time) => time.id).sort());
    }, 60_000);

    it('asks nobody who left while the plan was being started', async () => {
      const [ana, ben] = await makeFriends(2);
      const open = await openTransaction(actingAs(ben, 'public.leave_friend_circle()'));
      const starting = start(startPlan(ana, [ben]));
      await open.blocks();
      await open.commit();
      expect(await refusal(starting)).toBe(INVALID);
    }, 60_000);

    it.each(['answers', 'is asked'])('clears someone who %s as they leave', async (how) => {
      const people = await makeFriends(2);
      const [ana, ben] = people;
      const made = await makePlan(ana, ben);
      const plan = how === 'answers' ? made.plan : randomUUID();
      const open = await openTransaction(how === 'answers'
        ? actingAs(ben, `public.answer_friend_plan('${plan}', '{${made.friday}}', false)`)
        : actingAs(ana, `public.start_friend_plan('${plan}', ${movie}, '{${ben.memberId}}', '${JSON.stringify([FRIDAY])}')`));
      const leaving = start(leave(ben));
      await open.blocks();
      await open.commit();
      expect(await ok(leaving)).toBe(true);
      const state = await stateOf(plan, people);
      expect(state.answers).toEqual({ 0: 'none' });
      expect(state.times.flatMap((time) => state.markedBy(time.id))).toEqual([]);
    }, 60_000);

    it('never makes an account deletion fail: the plan gives way', async () => {
      const people = await makeFriends(3);
      const [ana, ben, cat] = people;
      const [circle] = (await ok(ana.client.from('friend_circles').select('id')))!;
      const { plan, friday } = await makePlan(ana, ben, cat);

      // The deletion has cleared Ben from the plan and now waits for the circle, so
      // anything that held the plan and waited for Ben's row could deadlock with it.
      const holding = await openTransaction(`select 1 from public.friend_circles where id = '${circle.id}' for update`);
      const deleting = start(deleteAccount(ben));
      await holding.blocks();
      expect(await refusal(pick(ana, plan, friday))).toBe(TRY_AGAIN);
      expect(await refusal(cancel(ana, plan))).toBe(TRY_AGAIN);
      await ok(answer(cat, plan, [friday]));
      await holding.commit();
      expect(await deleting).toBeNull();

      await ok(pick(ana, plan, friday));
      expect(await stateOf(plan, people)).toMatchObject({ answers: { 0: 'none', 2: 'times' }, going: [2] });
    }, 60_000);

    it('refuses the starter who left while they waited, and lets the person in charge pick', async () => {
      const people = await makeFriends(3);
      const [ana, ben, cat] = people;
      const { plan, friday } = await makePlan(ben, cat);
      const open = await openTransaction(actingAs(ben, 'public.leave_friend_circle()'));
      const picking = start(pick(ben, plan, friday));
      await open.blocks();
      await open.commit();
      expect(await refusal(picking)).toBe(DENIED);
      await ok(pick(ana, plan, friday));
      expect((await stateOf(plan, people)).picked).toBe(friday);
    }, 60_000);
  });
});

// Several circles for one person (MOV-691).

const IN_TEN = 'MC006';

const createMore = (user: User, circle_name = 'Another', member_name = 'Someone') =>
  user.client.rpc('create_another_friend_circle', { circle_name, member_name });
const joinMore = (user: User, invite_token_hash: string, member_name = 'Someone') =>
  user.client.rpc('join_another_friend_circle', { invite_token_hash, member_name });
const circlesOf = async (user: User) => (await ok(user.client.rpc('current_friend_circle_ids')))!;

/** A circle whose members joined in the order given, whatever others they are in. */
async function makeAnother(...members: User[]) {
  const id = (await ok(createMore(members[0])))!;
  const hash = newHash();
  await ok(rotateIn(members[0], id, hash));
  for (const other of members.slice(1)) expect(await ok(joinMore(other, hash))).toMatchObject([{ joined: true }]);
  return { hash, id };
}

/** Someone as the member they are in this circle. */
const placeIn = async (circleId: string, user: User): Promise<Friend> => ({
  ...user, memberId: (await memberRows(circleId))!.find((row) => row.user_id === user.id)!.id,
});

/** What someone shares in each circle: its movies, with the member ids and whether it is already known. */
async function sharedPerCircle(user: User) {
  const rows = (await ok(user.client.rpc('all_friend_circles_shared_movies')))!;
  const found: Record<string, Record<number, { known: boolean; with: string[] }>> = {};
  for (const row of rows) {
    (found[row.circle_id] ??= {})[row.movie_id] = { known: row.already_known, with: row.member_ids };
  }
  return found;
}

/** Ana and Ben are in both circles, Cat only in A and Dan only in B. Ana joined A first, Ben B. */
async function makeOverlap() {
  const [ana, ben, cat, dan] = await makeUsers(4);
  const b = await makeAnother(ben, dan);
  const a = await makeAnother(ana, ben, cat);
  expect(await ok(joinMore(ana, b.hash))).toMatchObject([{ joined: true }]);
  return { a, ana, b, ben, cat, dan };
}

describe('several circles — real database', () => {
  beforeAll(async () => {
    movie = await makeMovie();
  });

  it('lets a person start and join circles up to 10', async () => {
    const [ana, ben] = await makeUsers(2);
    const bens = await makeCircle(ben);
    const bensNext = await makeAnother(ben);
    const ids: string[] = [];
    for (let count = 1; count <= 9; count += 1) ids.push((await ok(createMore(ana, `  Circle \n ${count} `, ' Ana ')))!);
    expect(await refusal(createMore(ana, ' '))).toBe(INVALID);
    expect(await refusal(joinMore(ana, bens.hash, ' '))).toBe(INVALID);
    expect(await ok(joinMore(ana, bens.hash, 'Ana')))
      .toEqual([{ joined: true, circle_id: bens.id, circle_name: 'Movie night' }]);
    ids.push(bens.id);
    expect(await circlesOf(ana)).toEqual(ids);
    expect((await visibleTo(ana.client)).circles!.map((circle) => circle.name).sort())
      .toEqual([...Array.from({ length: 9 }, (_, index) => `Circle ${index + 1}`), 'Movie night']);

    // The eleventh. A dead link still gives nothing, and one of their own circles no change.
    const name = `eleventh-${randomUUID()}`;
    expect(await refusal(createMore(ana, name))).toBe(IN_TEN);
    expect(await ok(admin.from('friend_circles').select('id').eq('name', name))).toEqual([]);
    expect(await refusal(joinMore(ana, bensNext.hash))).toBe(IN_TEN);
    expect(await ok(joinMore(ana, newHash()))).toEqual([]);
    const before = await memberRows(bens.id);
    expect(await ok(joinMore(ana, bens.hash, 'Other name')))
      .toEqual([{ joined: false, circle_id: bens.id, circle_name: 'Movie night' }]);
    expect(await memberRows(bens.id)).toEqual(before);
    expect(await circlesOf(ana)).toEqual(ids);

    // Room again once they leave one.
    await ok(leaveNamed(ana, ids[3]));
    expect(await ok(joinMore(ana, bensNext.hash))).toMatchObject([{ joined: true }]);
    expect(await circlesOf(ana)).toEqual([...ids.filter((id) => id !== ids[3]), bensNext.id]);
  }, 60_000);

  it('still holds at most 20 people in a circle', async () => {
    const [ana, ben] = await makeUsers(2);
    const { hash, id } = await makeCircle(ana);
    await makeCircle(ben);
    const others = await Promise.all(Array.from({ length: 19 }, makeAccount));
    await ok(admin.from('friend_circle_members').insert(others.map((other) => ({
      circle_id: id, display_name: 'Someone', user_id: other.id,
    }))));
    expect(await refusal(joinMore(ben, hash))).toBe(FULL);
    expect(await ok(joinMore(ana, hash))).toMatchObject([{ joined: false }]);
  }, 60_000);

  it('keeps the functions of older apps to one circle', async () => {
    const [ana, ben] = await makeUsers(2);
    const first = await makeCircle(ana);
    const second = await makeAnother(ben, ana);
    const other = await makeAnother(ben);
    expect(await refusal(create(ana))).toBe(IN_A_CIRCLE);
    expect(await refusal(join(ana, other.hash))).toBe(IN_A_CIRCLE);
    for (const { hash, id } of [first, second]) {
      expect(await ok(join(ana, hash))).toMatchObject([{ joined: false, circle_id: id }]);
    }
    expect(await circlesOf(ana)).toEqual([first.id, second.id]);
  }, 60_000);

  it('needs a person, and keeps the helpers private', async () => {
    const [ana] = await makeUsers(1);
    for (const client of [createClient<Database>(url, anonKey, options), admin]) {
      expect(await refusal(createMore({ id: '', client }))).toBe(DENIED);
      expect(await refusal(joinMore({ id: '', client }, newHash()))).toBe(DENIED);
    }
    for (const [helper, args] of [
      ['lock_friend_circle_actor', { actor_user_id: ana.id }],
      ['require_friend_circle_place', { actor_user_id: ana.id, most_circles: 99 }],
      ['create_friend_circle_within', { circle_name: 'Mine', member_name: 'Ana', most_circles: 99 }],
      ['join_friend_circle_within', { invite_token_hash: newHash(), member_name: 'Ana', most_circles: 99 }],
    ] as const) {
      expect(await refusal(ana.client.rpc(helper as never, args as never))).toBe(DENIED);
    }
  }, 60_000);

  it('matches movies, lists that count and already known inside each circle', async () => {
    const { a, ana, b, ben, cat, dan } = await makeOverlap();
    const [anaA, benA, catA] = await Promise.all([ana, ben, cat].map(async (user) => (await placeIn(a.id, user)).memberId));
    const [anaB, benB, danB] = await Promise.all([ana, ben, dan].map(async (user) => (await placeIn(b.id, user)).memberId));
    expect(new Set([anaA, benA, anaB, benB]).size).toBe(4);

    const [onList, everywhere] = await Promise.all([makeMovie(), makeMovie()]);
    const list = await makeList([ana, ben], onList);
    for (const user of [ana, ben, cat, dan]) await want(user, everywhere);
    await want(cat, onList);
    await want(dan, onList);
    const all = { known: false };
    const inA = { [everywhere]: { ...all, with: [benA, catA] } };
    const inB = { [everywhere]: { ...all, with: [benB, danB] } };
    expect(await sharedPerCircle(ana)).toEqual({ [a.id]: inA, [b.id]: inB });

    // Counted in A only: a match there with Cat, and none in B with Dan, who wants it too.
    await ok(setCountsIn(ana, a.id, list, true));
    expect(await ok(countedIn(ana, a.id))).toEqual([list]);
    expect(await ok(countedIn(ana, b.id))).toEqual([]);
    expect(await sharedPerCircle(ana)).toEqual({
      [a.id]: { ...inA, [onList]: { known: false, with: [catA] } }, [b.id]: inB,
    });
    expect(await sharedPerCircle(dan)).toEqual({ [b.id]: { [everywhere]: { ...all, with: [benB, anaB] } } });

    // Ben counts it in B only: the two share no list in either, so nothing is already known.
    await ok(setCountsIn(ben, b.id, list, true));
    expect((await sharedPerCircle(ana))[a.id][onList]).toEqual({ known: false, with: [catA] });
    expect((await sharedPerCircle(ana))[b.id]).toEqual(inB);

    // Both count it in both. News in A because of Cat, known in B once Dan has watched it.
    await ok(setCountsIn(ana, b.id, list, true));
    await ok(setCountsIn(ben, a.id, list, true));
    await watched(dan, onList);
    expect(await sharedPerCircle(ana)).toEqual({
      [a.id]: { ...inA, [onList]: { known: false, with: [benA, catA] } },
      [b.id]: { ...inB, [onList]: { known: true, with: [benB] } },
    });

    // Off in A leaves B as it is.
    await ok(setCountsIn(ana, a.id, list, false));
    expect(await ok(countedIn(ana, a.id))).toEqual([]);
    expect(await ok(countedIn(ana, b.id))).toEqual([list]);
    expect((await sharedPerCircle(ana))[a.id]).toEqual(inA);
    expect((await sharedPerCircle(ana))[b.id][onList]).toEqual({ known: true, with: [benB] });
  }, 60_000);

  it('tells the people in one circle nothing about another', async () => {
    const { a, ana, b, ben, cat, dan } = await makeOverlap();
    await ok(admin.from('friend_circles').update({ name: 'Secret' }).eq('id', b.id));
    const only = await makeMovie();
    for (const user of [ana, ben, dan]) await want(user, only);
    const [anaB, benB, danB] = await Promise.all([ana, ben, dan].map((user) => placeIn(b.id, user)));
    const { plan } = await makePlan(anaB, benB, danB);

    // Everything Cat, who is only in A, can read or call.
    expect((await visibleTo(cat.client)).circles!.map((circle) => circle.id)).toEqual([a.id]);
    const rows = (await ok(cat.client.from('friend_circle_members').select('id, circle_id, display_name, joined_at')))!;
    expect(rows.map((row) => row.id).sort()).toEqual((await memberRows(a.id))!.map((row) => row.id).sort());
    expect(await circlesOf(cat)).toEqual([a.id]);
    expect(await sharedPerCircle(cat)).toEqual({});
    expect(await readable(cat.client, plan)).toEqual([0, 0, 0, 0]);
    expect(await ok(cat.client.rpc('current_friend_plan_ids'))).toEqual([]);
    expect(await refusal(countedIn(cat, b.id))).toBe(DENIED);
    expect(await refusal(leaveNamed(cat, b.id))).toBe(DENIED);
    expect(await refusal(startPlan(await placeIn(a.id, cat), [danB]))).toBe(INVALID);

    // Those in both see both, with someone else's name and id in each.
    expect((await visibleTo(ana.client)).circles!.map((circle) => circle.id).sort()).toEqual([a.id, b.id].sort());
    expect(Object.keys(await sharedPerCircle(ana)).sort()).toEqual([a.id, b.id].sort());
  }, 60_000);

  it('keeps each plan inside one circle', async () => {
    const { a, ana, b, ben, cat, dan } = await makeOverlap();
    const [anaA, benA, catA] = await Promise.all([ana, ben, cat].map((user) => placeIn(a.id, user)));
    const [anaB, benB, danB] = await Promise.all([ana, ben, dan].map((user) => placeIn(b.id, user)));
    for (const mixed of [[catA, danB], [danB, catA], [benA, benB]]) {
      expect(await refusal(startPlan(ana, mixed))).toBe(INVALID);
    }

    // The same movie, once in each.
    const inA = await makePlan(anaA, benA, catA);
    const inB = await makePlan(anaB, danB);
    expect((await stateOf(inA.plan, [anaA, benA, catA])).row?.circle_id).toBe(a.id);
    expect(await stateOf(inB.plan, [anaB, danB])).toMatchObject({ row: { circle_id: b.id }, starter: 0 });
    const plansOf = async (user: User) => (await ok(user.client.rpc('current_friend_plan_ids')))!.sort();
    expect(await plansOf(ana)).toEqual([inA.plan, inB.plan].sort());
    // Ben is in both circles, but was asked to one plan. Being first in B doesn't show the other.
    expect(await plansOf(ben)).toEqual([inA.plan]);
    expect(await plansOf(cat)).toEqual([inA.plan]);
    expect(await plansOf(dan)).toEqual([inB.plan]);

    await ok(answer(ana, inA.plan, [inA.friday]));
    expect((await stateOf(inB.plan, [anaB, danB])).answers).toEqual({ 0: 'none', 1: 'none' });
    expect(await refusal(answer(ben, inB.plan, [inB.friday]))).toBe(DENIED);
  }, 60_000);

  it.each(['leaving', 'being removed'])('ends everything in one circle and nothing in the other on %s', async (how) => {
    const { a, ana, b, ben, cat, dan } = await makeOverlap();
    const [anaA, benA, catA] = await Promise.all([ana, ben, cat].map((user) => placeIn(a.id, user)));
    const [benB, danB] = await Promise.all([ben, dan].map((user) => placeIn(b.id, user)));
    const list = await makeList([ben], await makeMovie());
    await ok(setCountsIn(ben, a.id, list, true));
    await ok(setCountsIn(ben, b.id, list, true));
    const inA = await makePlan(anaA, benA, catA);
    const inB = await makePlan(benB, danB);
    await ok(answer(ben, inA.plan, [inA.friday]));
    await ok(answer(ben, inB.plan, [inB.friday]));
    const before = [await circleState(b.id), JSON.stringify(await stateOf(inB.plan, [benB, danB]))];

    // Ben joined B first, so this also shows that the named circle is the one that counts.
    if (how === 'leaving') await ok(leaveNamed(ben, a.id));
    else expect(await ok(removeIn(ana, a.id, benA.memberId))).toBe(true);
    expect(await memberIds(a.id)).toEqual([ana.id, cat.id]);
    expect(await circlesOf(ben)).toEqual([b.id]);
    expect((await circleState(a.id)).counted).toEqual([]);
    expect(await refusal(countedIn(ben, a.id))).toBe(DENIED);
    const state = await stateOf(inA.plan, [anaA, benA, catA]);
    expect(state.answers).toEqual({ 0: 'none', 2: 'none' });
    expect(state.markedBy(inA.friday)).toEqual([]);
    expect([await circleState(b.id), JSON.stringify(await stateOf(inB.plan, [benB, danB]))]).toEqual(before);

    // Back in A, with a new place and no choices.
    expect(await ok(joinMore(ben, a.hash))).toMatchObject([{ joined: true }]);
    expect(await circlesOf(ben)).toEqual([b.id, a.id]);
    expect(await ok(countedIn(ben, a.id))).toEqual([]);
    expect(await ok(countedIn(ben, b.id))).toEqual([list]);
  }, 60_000);

  it('uses the circle joined first where none is named, and then the next', async () => {
    const { a, ana, b, ben, cat, dan } = await makeOverlap();
    const list = await makeList([ana], await makeMovie());
    const target = await makeMovie();
    for (const user of [ana, cat, dan]) await want(user, target);
    const catA = await placeIn(a.id, cat);
    const danB = await placeIn(b.id, dan);

    expect(await ok(ana.client.rpc('current_friend_circle_id'))).toBe(a.id);
    expect(await ok(ben.client.rpc('current_friend_circle_id'))).toBe(b.id);
    await ok(setCounts(ana, list, true));
    expect(await countedBy(ana)).toEqual([list]);
    expect(await ok(countedIn(ana, b.id))).toEqual([]);
    expect(await sharedBy(ana)).toEqual({ [target]: [catA.memberId] });
    await newLink(ana);
    expect(await ok(remove(ana, danB.memberId))).toBe(false);
    expect(await ok(admin.from('friend_circle_invite_links').select('id')
      .eq('circle_id', b.id).is('revoked_at', null).eq('token_hash', b.hash))).toHaveLength(1);

    expect(await ok(leave(ana))).toBe(true);
    expect(await memberIds(a.id)).toEqual([ben.id, cat.id]);
    expect(await ok(ana.client.rpc('current_friend_circle_id'))).toBe(b.id);
    expect(await countedBy(ana)).toEqual([]);
    expect(await sharedBy(ana)).toEqual({ [target]: [danB.memberId] });
    // In charge in A, not in B.
    expect(await refusal(rotate(ana, newHash()))).toBe(DENIED);
    expect(await ok(leave(ana))).toBe(true);
    expect(await ok(leave(ana))).toBe(false);
    expect(await memberIds(b.id)).toEqual([ben.id, dan.id]);
  }, 60_000);

  it('clears every circle when an account is deleted', async () => {
    const { a, ana, b, ben, cat, dan } = await makeOverlap();
    const alone = await makeAnother(ana);
    const alsoAlone = await makeAnother(ana);
    const [anaB, benB, danB] = await Promise.all([ana, ben, dan].map((user) => placeIn(b.id, user)));
    const { plan } = await makePlan(anaB, danB);
    const list = await makeList([ana, cat]);
    for (const circle of [a, b, alone]) await ok(setCountsIn(ana, circle.id, list, true));

    expect(await deleteAccount(ana)).toBeNull();
    await expectCircle(alone.id, false);
    await expectCircle(alsoAlone.id, false);
    expect(await choicesAbout(list)).toEqual([]);
    expect(await memberIds(a.id)).toEqual([ben.id, cat.id]);
    expect(await memberIds(b.id)).toEqual([ben.id, dan.id]);
    // Ben is in charge of A now, and of the plan in B, where they always were.
    await ok(rotateIn(ben, a.id, newHash()));
    expect(await refusal(rotateIn(cat, a.id, newHash()))).toBe(DENIED);
    expect(await stateOf(plan, [anaB, benB, danB])).toMatchObject({ answers: { 2: 'none' }, starter: null });
    expect(await ok(ben.client.rpc('current_friend_plan_ids'))).toEqual([plan]);
  }, 60_000);

  describe.skipIf(!hasPsql)('at the same moment', () => {
    it('gives the tenth place to one of several', async () => {
      const [ana, ben] = await makeUsers(2);
      const targets = [await makeCircle(ben), await makeAnother(ben), await makeAnother(ben)];
      for (let count = 1; count <= 9; count += 1) await ok(createMore(ana));
      const open = await openTransaction(
        actingAs(ana, `joined from public.join_another_friend_circle('${targets[0].hash}', 'Ana')`));
      const waiting = [joinMore(ana, targets[1].hash), joinMore(ana, targets[2].hash), createMore(ana)]
        .map((call) => start<{ error: { code: string } | null }>(call));
      await open.blocks(3);
      await open.commit();
      for (const call of waiting) expect(await refusal(call)).toBe(IN_TEN);
      expect(await circlesOf(ana)).toHaveLength(10);
      for (const target of targets.slice(1)) expect(await memberIds(target.id)).toEqual([ben.id]);
    }, 60_000);

    it.each([
      ['create_friend_circle', () => "public.create_friend_circle('One', 'Cat')"],
      ['join_friend_circle', (hash: string) => `joined from public.join_friend_circle('${hash}', 'Cat')`],
      ['create_another_friend_circle', () => "public.create_another_friend_circle('One', 'Cat')"],
      ['join_another_friend_circle', (hash: string) => `joined from public.join_another_friend_circle('${hash}', 'Cat')`],
    ])('refuses older apps a second circle while %s runs, and lets the new functions in', async (_name, call) => {
      const [ana, cat] = await makeUsers(2);
      const first = await makeCircle(ana);
      const second = await makeAnother(ana);
      const open = await openTransaction(actingAs(cat, call(first.hash)));
      const creating = start(create(cat));
      const joiningOld = start(join(cat, second.hash));
      const joining = start(joinMore(cat, second.hash));
      await open.blocks(3);
      await open.commit();
      expect(await ok(joining)).toMatchObject([{ joined: true, circle_id: second.id }]);
      expect(await refusal(creating)).toBe(IN_A_CIRCLE);
      // It may run after the new one put them in that very circle, which changes nothing.
      const { data, error } = await joiningOld;
      if (error) expect(error.code).toBe(IN_A_CIRCLE);
      else expect(data).toMatchObject([{ joined: false }]);
      expect(await circlesOf(cat)).toHaveLength(2);
    }, 60_000);

    it('holds no circle while it waits for the person', async () => {
      const [ana, ben, cat] = await makeUsers(3);
      const { hash, id } = await makeCircle(ana);
      const open = await openTransaction(actingAs(cat, "public.create_another_friend_circle('One', 'Cat')"));
      const joining = start(joinMore(cat, hash));
      await open.blocks();
      // Waiting here would time the test out, because Cat's own lock is still held.
      expect(await ok(joinMore(ben, hash))).toMatchObject([{ joined: true }]);
      await open.commit();
      expect(await ok(joining)).toMatchObject([{ joined: true }]);
      expect(await memberIds(id)).toEqual([ana.id, ben.id, cat.id]);
    }, 60_000);

    it('cancels one of two account deletions that wait for each other, with nothing half done', async () => {
      const { a, ana, b, ben, cat, dan } = await makeOverlap();
      await ok(leaveNamed(dan, b.id));
      const before = { [ana.id]: await circlesOf(ana), [ben.id]: await circlesOf(ben) };
      // Each has done one circle of its cascade, in a different order, and goes on to the other.
      const clearing = (user: User, circle: string) =>
        openTransaction(`delete from public.friend_circle_members where user_id = '${user.id}' and circle_id = '${circle}'`);
      const deleting = (user: User) => `delete from auth.users where id = '${user.id}'`;
      const one = await clearing(ana, a.id);
      const two = await clearing(ben, b.id);
      const first = one.finish(deleting(ana));
      await two.blocks();
      const errors = [await two.finish(deleting(ben)), await first];
      expect(errors.filter((error) => error.includes('deadlock detected'))).toHaveLength(1);
      expect(errors.filter((error) => error === '')).toHaveLength(1);

      const kept = errors[0] ? ben : ana;
      expect(await circlesOf(kept)).toEqual(before[kept.id]);
      expect(await deleteAccount(kept)).toBeNull();
      await expectCircle(b.id, false);
      expect(await memberIds(a.id)).toEqual([cat.id]);
    }, 60_000);
  });
});
