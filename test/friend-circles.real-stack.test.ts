/**
 * MOV-636: friends circles, called the way a signed-in person's client can.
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
  };
}

/** Statements run as a signed-in person, inside openTransaction(). */
const actingAs = (user: User, call: string) => `
  select set_config('request.jwt.claims', '{"sub":"${user.id}","role":"authenticated"}', true);
  set local role authenticated;
  select ${call}`;

/** Starts a call now, so that it can be left waiting. */
const start = <T>(call: PromiseLike<T>) => Promise.resolve(call);

describe('friends circles — real database', () => {
  beforeAll(() => {
    if (process.env.CI) expect(hasPsql, 'the real-stack lane needs psql').toBe(true);
  });

  afterAll(async () => {
    for (const id of users) await admin.auth.admin.deleteUser(id);
    if (movieIds.length) await admin.from('movies').delete().in('id', movieIds);
  }, 60_000);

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
    // Ben has this one only on a shared list, which never counts.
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
    for (const helper of ['require_friend_circle_actor', 'lock_friend_circle_in_charge']) {
      expect(await refusal(ana.client.rpc(helper as never))).toBe(DENIED);
    }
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
