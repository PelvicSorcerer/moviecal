/**
 * MOV-728: each person's own order on a shared list, and everyone's order, called the way
 * a signed-in person's client can. For two people or devices at the same moment, psql holds
 * one transaction open, so the order is certain.
 * Lane: real-stack (npm run lane:real-stack)
 */
import { spawn, spawnSync } from 'node:child_process';
import { randomInt, randomUUID } from 'node:crypto';

import { createClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { Database } from '../src/lib/supabase/database';

const { NEXT_PUBLIC_SUPABASE_URL: url = '', NEXT_PUBLIC_SUPABASE_ANON_KEY: anonKey = '' } = process.env;
if (!/^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):54321\/?$/.test(url)) {
  throw new Error('MOV-728 real-stack tests require local Supabase.');
}

const DATABASE = 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const PSQL_ARGS = [DATABASE, '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1'];
const hasPsql = spawnSync('psql', ['--version']).status === 0;

const options = { auth: { autoRefreshToken: false, persistSession: false } };
const admin = createClient<Database>(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, options);
type User = { id: string; client: ReturnType<typeof createClient<Database>> };

const [DENIED, INVALID, NOT_ON_LIST, AFTER_GONE, TRY_AGAIN] = ['42501', '22023', 'MC011', 'MC012', '55P03'];

const users = new Set<string>();
const movieIds: number[] = [];

/** The value a call returned. Fails the test if it was refused. */
async function ok<T>(call: PromiseLike<{ data: T; error: unknown }>): Promise<T> {
  const { data, error } = await call;
  expect(error).toBeNull();
  return data;
}

/** The error code of a call that must be refused. */
const refusal = async (call: PromiseLike<{ error: { code: string } | null }>) => (await call).error?.code;

async function makeUser(): Promise<User> {
  const runId = randomUUID();
  const credentials = { email: `rs-mov728-${runId}@moviecal.test`, password: `Moviecal-${runId}-Aa1!` };
  const id = (await ok(admin.auth.admin.createUser({ ...credentials, email_confirm: true }))).user!.id;
  users.add(id);
  const client = createClient<Database>(url, anonKey, options);
  expect((await client.auth.signInWithPassword(credentials)).error).toBeNull();
  return { client, id };
}

async function makeMovies(count: number) {
  const ids = (await ok(admin.from('movies').insert(Array.from({ length: count }, () => ({
    tmdb_id: 1_700_000_000 + randomInt(100_000_000), title: 'MOV-728', release_date: '2020-05-14',
  }))).select('id')))!.map((row) => row.id);
  movieIds.push(...ids);
  return ids;
}

const addMember = (watchlist_id: string, user: User, accepted_at: string | null = new Date().toISOString()) =>
  ok(admin.from('watchlist_memberships').insert({ accepted_at, role: 'editor', user_id: user.id, watchlist_id }));

/** A shared list with its people, and the ids of its items as a, b, c and so on. */
async function makeList(peopleCount = 2, movieCount = 4) {
  const people = await Promise.all(Array.from({ length: peopleCount }, makeUser));
  const id = (await ok(admin.from('watchlists')
    .insert({ kind: 'shared', name: 'MOV-728', owner_user_id: people[0].id }).select('id').single()))!.id;
  for (const person of people.slice(1)) await addMember(id, person);
  const items: string[] = [];
  for (const movie_id of await makeMovies(movieCount)) {
    items.push((await ok(people[0].client.from('watchlist_items')
      .insert({ movie_id, watchlist_id: id }).select('id').single()))!.id);
  }
  return { id, items, people };
}

const place = ({ client }: User, target_watchlist_id: string, target_item_id: string, after_item_id: string | null, roughly?: boolean) =>
  client.rpc('place_own_watchlist_item', { after_item_id, roughly, target_item_id, target_watchlist_id });
const placeLast = ({ client }: User, target_watchlist_id: string, target_item_ids: string[]) =>
  client.rpc('place_own_watchlist_items_last', { target_item_ids, target_watchlist_id });
const unplace = ({ client }: User, target_watchlist_id: string, target_item_id: string) =>
  client.rpc('unplace_own_watchlist_item', { target_item_id, target_watchlist_id });
const clear = ({ client }: User, target_watchlist_id: string) => client.rpc('clear_own_list_order', { target_watchlist_id });
const everyones = ({ client }: User, target_watchlist_id: string) =>
  client.rpc('read_everyones_list_order', { target_watchlist_id });

/** The person's own places on a list, as their client reads them. */
const places = async ({ client }: User, list: string) => (await ok(client.from('watchlist_own_places')
  .select('*').eq('watchlist_id', list).order('position')))!;
const order = async (user: User, list: string) => (await places(user, list)).map((row) => row.item_id);

/** The list order, which nothing here may change. */
const listOrder = async (list: string) => ok(admin.from('watchlist_items')
  .select('id, position, placed_at, placed_roughly').eq('watchlist_id', list).order('id'));

const leave = (list: string, user: User) =>
  ok(admin.from('watchlist_memberships').delete().eq('watchlist_id', list).eq('user_id', user.id));
const setAccepted = (by: User, list: string, user: User, accepted_at: string | null) =>
  ok(by.client.from('watchlist_memberships').update({ accepted_at }).eq('watchlist_id', list).eq('user_id', user.id));

function psql(input: string) {
  const { stderr, stdout } = spawnSync('psql', PSQL_ARGS, { encoding: 'utf8', input });
  expect(stderr).toBe('');
  return stdout.trim();
}

/** Runs statements and keeps their transaction open until commit() is called. */
async function openTransaction(statements: string) {
  const child = spawn('psql', PSQL_ARGS);
  let output = '';
  child.stderr.on('data', (chunk) => { output += chunk; });
  child.stdout.on('data', (chunk) => { output += chunk; });
  const closed = new Promise<number | null>((resolve) => { child.on('close', resolve); });
  child.stdin.write(`begin;\nselect 'pid=' || pg_backend_pid();\n${statements};\n\\echo ready\n`);
  await expect.poll(() => output, { timeout: 10_000, interval: 20 }).toContain('ready');
  const pid = /pid=(\d+)/.exec(output)![1];
  return {
    /** Resolves once a call is waiting for this transaction. */
    async blocks() {
      await expect.poll(() => psql(
        `select count(*) from pg_stat_activity where ${pid} = any(pg_blocking_pids(pid));`,
      ), { timeout: 5_000, interval: 50 }).toBe('1');
    },
    async commit() {
      child.stdin.end('commit;\n');
      expect(await closed, output).toBe(0);
    },
  };
}

/** A call made as a signed-in person, inside openTransaction(). */
const actingAs = (user: User, call: string) => `
  select set_config('request.jwt.claims', '{"sub":"${user.id}","role":"authenticated"}', true);
  set local role authenticated;
  select ${call}`;

/** Holds `first` open, starts `second`, checks that it waits, then lets both finish. */
async function together<T>(first: string, second: () => PromiseLike<T>): Promise<T> {
  const holding = await openTransaction(first);
  const waiting = Promise.resolve(second());
  await holding.blocks();
  await holding.commit();
  return waiting;
}

beforeAll(() => {
  if (process.env.CI) expect(hasPsql, 'the real-stack lane needs psql').toBe(true);
});

afterAll(async () => {
  for (const id of users) await admin.auth.admin.deleteUser(id);
  if (movieIds.length) await admin.from('movies').delete().in('id', movieIds);
}, 60_000);

/** How many places are stored for a list, whoever's they are. No API role can count them. */
const stored = (list: string) => Number(psql(
  `select count(*) from public.watchlist_own_places where watchlist_id = '${list}';`,
));

describe('your own order — real database', () => {
  it('places, moves, puts back and clears, for that person alone', async () => {
    const { id, items: [a, b, c, d], people: [owner, editor] } = await makeList();
    await ok(owner.client.rpc('place_watchlist_items_last', { target_item_ids: [d, a], target_watchlist_id: id }));
    const before = await listOrder(id);
    await ok(placeLast(editor, id, [d, c]));
    const editors = await places(editor, id);

    await ok(place(owner, id, c, null));
    expect(await order(owner, id)).toEqual([c]);
    const [placed] = await places(owner, id);
    expect(Math.abs(Date.parse(placed.placed_at) - Date.now())).toBeLessThan(60_000);
    expect(placed.placed_roughly).toBe(false);

    // Up, down, to the top, next to each other, and in between.
    await ok(place(owner, id, a, c));
    await ok(place(owner, id, b, c));
    expect(await order(owner, id)).toEqual([c, b, a]);
    await ok(place(owner, id, d, null));
    expect(await order(owner, id)).toEqual([d, c, b, a]);
    await ok(place(owner, id, d, b));
    expect(await order(owner, id)).toEqual([c, b, d, a]);
    await ok(place(owner, id, a, c));
    expect(await order(owner, id)).toEqual([c, a, b, d]);
    await ok(place(owner, id, c, d));
    expect(await order(owner, id)).toEqual([a, b, d, c]);

    await ok(unplace(owner, id, b));
    await ok(unplace(owner, id, b));
    expect(await order(owner, id)).toEqual([a, d, c]);
    await ok(clear(owner, id));
    await ok(clear(owner, id));
    expect(await order(owner, id)).toEqual([]);

    expect(await places(editor, id)).toEqual(editors);
    expect(await listOrder(id)).toEqual(before);
    // The other way around: changing the list order leaves own orders alone.
    await ok(owner.client.rpc('clear_list_order', { target_watchlist_id: id }));
    expect(await places(editor, id)).toEqual(editors);
  }, 60_000);

  it('keeps when and how surely each movie was placed', async () => {
    const { id, items: [a, b, c], people: [owner] } = await makeList(1, 3);
    await ok(placeLast(owner, id, [a, b, c]));
    const before = new Map((await places(owner, id)).map((row) => [row.item_id, row]));

    // The spot it already has.
    await ok(place(owner, id, b, a, true));
    let after = new Map((await places(owner, id)).map((row) => [row.item_id, row]));
    expect(await order(owner, id)).toEqual([a, b, c]);
    expect(after.get(b)!.placed_roughly).toBe(true);
    expect(Date.parse(after.get(b)!.placed_at)).toBeGreaterThan(Date.parse(before.get(b)!.placed_at));
    expect(after.get(c)!.placed_at).toBe(before.get(c)!.placed_at);

    // Being passed keeps both; placing it again without saying so clears the flag.
    await ok(place(owner, id, c, null));
    const passed = new Map((await places(owner, id)).map((row) => [row.item_id, row]));
    expect(passed.get(b)).toMatchObject({ placed_at: after.get(b)!.placed_at, placed_roughly: true });
    await ok(place(owner, id, b, a));
    after = new Map((await places(owner, id)).map((row) => [row.item_id, row]));
    expect(after.get(b)!.placed_roughly).toBe(false);
  }, 60_000);

  it('places several after the last one, whatever ids it gets', async () => {
    const { id, items: [a, b, c, d], people: [owner] } = await makeList(1);
    const other = await makeList(1, 1);
    await ok(place(owner, id, b, null, true));
    const [first] = await places(owner, id);

    expect(await ok(placeLast(owner, id, [d, other.items[0], b, randomUUID(), a, d, null as never]))).toBe(2);
    expect(await order(owner, id)).toEqual([b, d, a]);
    expect((await places(owner, id))[0]).toEqual(first);
    expect(await ok(placeLast(owner, id, []))).toBe(0);
    expect(await refusal(placeLast(owner, id, null as never))).toBe(INVALID);
    expect(await ok(placeLast(owner, id, [c]))).toBe(1);
    expect(await order(owner, id)).toEqual([b, d, a, c]);
  }, 60_000);

  it('refuses a movie or a neighbour that is not there, and changes nothing', async () => {
    const { id, items: [a, b, c, d], people: [owner, editor] } = await makeList();
    const other = await makeList(1, 1);
    await ok(placeLast(owner, id, [a, b, c]));
    await ok(placeLast(editor, id, [d]));
    await ok(owner.client.from('watchlist_items').delete().eq('id', b));
    const before = await places(owner, id);
    expect(before.map((row) => row.item_id)).toEqual([a, c]);

    expect(await refusal(place(owner, id, c, b))).toBe(AFTER_GONE);
    // Placed by someone else only.
    expect(await refusal(place(owner, id, a, d))).toBe(AFTER_GONE);
    expect(await refusal(place(owner, id, a, other.items[0]))).toBe(AFTER_GONE);
    expect(await refusal(place(owner, id, b, a))).toBe(NOT_ON_LIST);
    expect(await refusal(place(owner, id, other.items[0], a))).toBe(NOT_ON_LIST);
    expect(await refusal(unplace(owner, id, b))).toBe(NOT_ON_LIST);
    expect(await refusal(place(owner, id, a, a))).toBe(INVALID);
    // A call that lost its neighbour fails instead of moving the movie to the top.
    expect(await refusal(place(owner, id, c, undefined as never))).toBe('PGRST202');
    expect(await places(owner, id)).toEqual(before);
  }, 60_000);
});

describe('who can see and change it — real database', () => {
  it('gives nobody another person\'s places, and no direct way to write any', async () => {
    const { id, items: [a, b], people: [owner, editor] } = await makeList(2, 2);
    await ok(placeLast(editor, id, [b, a]));
    const table = (client: User['client']) => client.from('watchlist_own_places');

    expect(await ok(table(owner.client).select('*'))).toEqual([]);
    expect(await ok(table(owner.client).select('*').eq('user_id', editor.id))).toEqual([]);
    expect(await ok(owner.client.from('watchlist_items').select('id, watchlist_own_places(position)').eq('watchlist_id', id)))
      .toEqual(expect.arrayContaining([{ id: a, watchlist_own_places: [] }, { id: b, watchlist_own_places: [] }]));
    expect(await refusal(table(admin).select('*'))).toBe(DENIED);
    expect(await refusal(table(createClient<Database>(url, anonKey, options)).select('*'))).toBe(DENIED);

    const row = { item_id: a, placed_at: new Date().toISOString(), position: 9, user_id: editor.id, watchlist_id: id };
    for (const { client } of [owner, editor]) {
      expect(await refusal(table(client).insert(row as never))).toBe(DENIED);
      expect(await refusal(table(client).update({ position: 9 } as never).eq('item_id', a))).toBe(DENIED);
      expect(await refusal(table(client).delete().eq('item_id', a))).toBe(DENIED);
    }
    expect(await order(editor, id)).toEqual([b, a]);
  }, 60_000);

  it('gives an invitee, a former member and an outsider one answer, also for no list', async () => {
    const { id, items: [a, b], people: [owner, former, third] } = await makeList(3, 2);
    const [invited, outsider] = [await makeUser(), await makeUser()];
    await addMember(id, invited, null);
    for (const person of [owner, former, third]) await ok(placeLast(person, id, [a, b]));
    await leave(id, former);
    const before = [await places(owner, id), await places(third, id)];

    for (const person of [invited, former, outsider]) {
      const answers = await Promise.all([id, randomUUID()].map(async (list) => (await Promise.all([
        place(person, list, b, null), place(person, list, b, b), placeLast(person, list, [a]),
        placeLast(person, list, null as never), unplace(person, list, a), clear(person, list), everyones(person, list),
      ])).map(({ error }) => error)));
      expect(answers[0]).toEqual(answers[1]);
      for (const error of answers[0]) expect(error).toMatchObject({ code: DENIED });
      expect(await places(person, id)).toEqual([]);
    }

    const signedOut = { client: createClient<Database>(url, anonKey, options), id: '' };
    for (const caller of [signedOut, { client: admin, id: '' }]) {
      expect(await refusal(clear(caller, id))).toBe(DENIED);
      expect(await refusal(everyones(caller, id))).toBe(DENIED);
    }
    expect(await refusal(owner.client.rpc('lock_own_list_order' as never, { target_watchlist_id: id } as never))).toBe(DENIED);
    expect([await places(owner, id), await places(third, id)]).toEqual(before);
  }, 60_000);

  it('refuses a personal list like one that does not exist', async () => {
    const ana = await makeUser();
    const list = (await ok(ana.client.rpc('ensure_personal_watchlist_for_user', { target_user_id: ana.id })))!;
    const answers = await Promise.all([list, randomUUID()].map((id) => clear(ana, id)));
    expect(answers[0].error).toMatchObject({ code: DENIED });
    expect(answers[0].error).toEqual(answers[1].error);
  }, 60_000);
});

describe('everyone\'s order — real database', () => {
  it('needs two people\'s orders, and is gone with fewer', async () => {
    const { id, items: [a, b], people: [owner, editor, idle] } = await makeList(3, 2);
    expect(await ok(everyones(idle, id))).toBeNull();
    await ok(placeLast(owner, id, [b, a]));
    expect(await ok(everyones(owner, id))).toBeNull();
    await ok(place(editor, id, b, null));
    const expected = { item_ids: [b, a], not_placed_item_ids: [], order_count: 2, people_count: 3 };
    for (const person of [owner, editor, idle]) expect(await ok(everyones(person, id))).toEqual(expected);
    await ok(clear(editor, id));
    expect(await ok(everyones(owner, id))).toBeNull();
  }, 60_000);

  it('follows the rules with two people', async () => {
    const { id, items: [a, b, c, d, e, f], people: [owner, editor] } = await makeList(2, 6);
    await ok(placeLast(owner, id, [d, a, b]));
    await ok(placeLast(editor, id, [c, a]));
    // a 2+2. d 1+3 and c 4+1 fill the gaps with one below the last. b 3+3.
    // a and d tie at 4: a's worst place is 2, d's 3.
    // Nobody placed e or f, which come last, longest on the list first.
    const expected = { item_ids: [a, d, c, b], not_placed_item_ids: [e, f], order_count: 2, people_count: 2 };
    expect(await ok(everyones(owner, id))).toEqual(expected);

    // Gaps in the stored numbers don't count.
    await ok(place(owner, id, e, d));
    await ok(unplace(owner, id, e));
    expect(await ok(everyones(editor, id))).toEqual(expected);

    // One person's watched marks change nothing for the other, or for themselves.
    await ok(admin.from('watched_movies').insert((await ok(admin.from('watchlist_items')
      .select('movie_id').in('id', [a, d])))!.map(({ movie_id }) => ({ movie_id, user_id: editor.id }))));
    for (const person of [owner, editor]) expect(await ok(everyones(person, id))).toEqual(expected);
  }, 60_000);

  it('follows the rules with three people, and gives a full tie to the movie longest on the list', async () => {
    const { id, items: [a, b, c, d], people: [owner, second, third] } = await makeList(3);
    await ok(placeLast(owner, id, [a, b, c]));
    await ok(placeLast(second, id, [b, c, a]));
    await ok(placeLast(third, id, [c, a, b]));
    const expected = { item_ids: [a, b, c], not_placed_item_ids: [d], order_count: 3, people_count: 3 };
    expect(await ok(everyones(third, id))).toEqual(expected);

    await ok(owner.client.from('watchlist_items').update({ added_at: '2020-01-01T00:00:00Z' }).eq('id', c));
    expect((await ok(everyones(third, id)))!.item_ids).toEqual([c, a, b]);

    // One person puts d first: 4 + 4 + 1 = 9 against 7 for c, 8 for a and b.
    // Then a second does: 4 + 1 + 1 = 6 against 8, 8 and 8.
    await ok(place(third, id, d, null));
    expect((await ok(everyones(owner, id)))!.item_ids).toEqual([c, a, b, d]);
    await ok(place(second, id, d, null));
    expect(await ok(everyones(owner, id)))
      .toEqual({ ...expected, item_ids: [d, c, a, b], not_placed_item_ids: [] });
  }, 60_000);

  it('is not shown while someone in it is unaccepted, which would give theirs away', async () => {
    const { id, items: [a, b], people: [owner, second, third] } = await makeList(3, 2);
    for (const person of [owner, second, third]) await ok(placeLast(person, id, [a, b]));
    await setAccepted(owner, id, second, null);
    expect(await ok(everyones(owner, id))).toBeNull();
    expect(await places(second, id)).toEqual([]);
    await setAccepted(owner, id, second, new Date().toISOString());
    expect(await ok(everyones(owner, id))).toMatchObject({ order_count: 3 });
    expect(await order(second, id)).toEqual([a, b]);
  }, 60_000);
});

describe('leaving nothing behind — real database', () => {
  it.runIf(hasPsql)('forgets a movie, a member who leaves or is removed, and the list', async () => {
    const { id, items: [a, b, c], people: [owner, leaver, removed] } = await makeList(3, 3);
    for (const person of [owner, leaver, removed]) await ok(placeLast(person, id, [a, b, c]));
    await ok(leaver.client.from('watchlist_items').delete().eq('id', b));
    expect(stored(id)).toBe(6);
    for (const person of [owner, leaver, removed]) expect(await order(person, id)).toEqual([a, c]);

    await leave(id, leaver);
    await ok(owner.client.from('watchlist_memberships').delete().eq('watchlist_id', id).eq('user_id', removed.id));
    expect(stored(id)).toBe(2);
    // The last person's own order stays, and someone who comes back starts again.
    expect(await order(owner, id)).toEqual([a, c]);
    await addMember(id, leaver);
    expect(await order(leaver, id)).toEqual([]);

    await ok(owner.client.from('watchlists').delete().eq('id', id));
    expect(stored(id)).toBe(0);
  }, 60_000);

  it.runIf(hasPsql)('forgets a deleted account, and hands over a list without its old owner\'s order', async () => {
    const { id, items: [a, b], people: [owner, next, member] } = await makeList(3, 2);
    await ok(placeLast(owner, id, [a, b]));
    await ok(placeLast(next, id, [b, a]));
    await ok(placeLast(member, id, [b]));
    expect((await admin.auth.admin.deleteUser(member.id)).error).toBeNull();
    expect(stored(id)).toBe(4);
    expect((await admin.auth.admin.deleteUser(owner.id)).error).toBeNull();
    expect((await ok(admin.from('watchlists').select('owner_user_id').eq('id', id).single()))!.owner_user_id).toBe(next.id);
    expect(stored(id)).toBe(2);
    expect(await order(next, id)).toEqual([b, a]);
    expect((await admin.auth.admin.deleteUser(next.id)).error).toBeNull();
    expect(stored(id)).toBe(0);
  }, 60_000);

  it.runIf(hasPsql)('hands no places over with a membership', async () => {
    const { id, items: [a, b], people: [owner, editor] } = await makeList(2, 2);
    const friend = await makeUser();
    const memberships = () => owner.client.from('watchlist_memberships');
    await ok(placeLast(editor, id, [a, b]));
    // Changes that leave it the same person's keep them.
    await ok(memberships().update({ id: randomUUID() }).eq('watchlist_id', id).eq('user_id', editor.id));
    expect(await order(editor, id)).toEqual([a, b]);

    await ok(memberships().update({ user_id: friend.id }).eq('watchlist_id', id).eq('user_id', editor.id));
    expect(await order(friend, id)).toEqual([]);
    expect(stored(id)).toBe(0);

    await ok(placeLast(friend, id, [a, b]));
    const other = (await ok(admin.from('watchlists')
      .insert({ kind: 'shared', name: 'MOV-728', owner_user_id: owner.id }).select('id').single()))!.id;
    await ok(memberships().update({ watchlist_id: other }).eq('watchlist_id', id).eq('user_id', friend.id));
    expect([stored(id), stored(other)]).toEqual([0, 0]);
  }, 60_000);

  it.runIf(hasPsql)('forgets a row that becomes another movie or goes to another list', async () => {
    const { id, items: [a, b, c], people: [owner, editor] } = await makeList(2, 3);
    const other = (await ok(admin.from('watchlists')
      .insert({ kind: 'shared', name: 'MOV-728', owner_user_id: owner.id }).select('id').single()))!.id;
    for (const person of [owner, editor]) await ok(placeLast(person, id, [a, b, c]));
    const [movie_id] = await makeMovies(1);
    await ok(owner.client.from('watchlist_items').update({ movie_id }).eq('id', b));
    await ok(owner.client.from('watchlist_items').update({ watchlist_id: other }).eq('id', a));
    // Another change to the row leaves its places alone.
    await ok(owner.client.from('watchlist_items').update({ added_at: '2026-01-02T00:00:00Z' }).eq('id', c));
    for (const person of [owner, editor]) expect(await order(person, id)).toEqual([c]);
    expect([stored(id), stored(other)]).toEqual([2, 0]);
  }, 60_000);
});

describe.runIf(hasPsql)('at the same moment — real database', () => {
  it('keeps two quick moves by one person on two devices', async () => {
    const { id, items: [a, b, c, d], people: [owner] } = await makeList(1);
    await ok(placeLast(owner, id, [a, b, c, d]));
    const second = await together(
      actingAs(owner, `public.place_own_watchlist_item('${id}', '${d}', null)`),
      () => place(owner, id, a, c),
    );
    expect(second.error).toBeNull();
    expect(await order(owner, id)).toEqual([d, b, c, a]);
  }, 60_000);

  it('places every movie once when one person starts with all on two devices', async () => {
    const { id, items: [a, b, c, d], people: [owner] } = await makeList(1);
    expect(await together(
      actingAs(owner, `public.place_own_watchlist_items_last('${id}', array['${a}','${b}','${c}','${d}']::uuid[])`),
      () => placeLast(owner, id, [d, c, b, a]),
    )).toMatchObject({ data: 0, error: null });
    expect(await order(owner, id)).toEqual([a, b, c, d]);
  }, 60_000);

  it('makes nobody else wait, and refuses an outsider without waiting', async () => {
    const { id, items: [a, b], people: [owner, editor] } = await makeList(2, 2);
    const outsider = await makeUser();
    const holding = await openTransaction(actingAs(owner, `public.place_own_watchlist_item('${id}', '${a}', null)`));
    await ok(place(editor, id, b, null));
    const [movie_id] = await makeMovies(1);
    await ok(editor.client.from('watchlist_items').insert({ movie_id, watchlist_id: id }));
    await holding.commit();
    expect([await order(owner, id), await order(editor, id)]).toEqual([[a], [b]]);

    const locked = await openTransaction(`select 1 from public.watchlists where id = '${id}' for update`);
    expect(await refusal(clear(outsider, id))).toBe(DENIED);
    await locked.commit();
  }, 60_000);

  it('waits for a change to the list order, then goes through', async () => {
    const { id, items: [a, b], people: [owner, editor] } = await makeList(2, 2);
    const own = await together(
      actingAs(owner, `public.place_watchlist_item('${id}', '${a}', null)`),
      () => place(editor, id, a, null),
    );
    expect(own.error).toBeNull();
    const list = await together(
      actingAs(editor, `public.place_own_watchlist_item('${id}', '${b}', null)`),
      () => owner.client.rpc('place_watchlist_item', { after_item_id: null, target_item_id: b, target_watchlist_id: id }),
    );
    expect(list.error).toBeNull();
    expect(await order(editor, id)).toEqual([b, a]);
  }, 60_000);

  it('fails cleanly while a movie is being removed, and never holds the removal up for good', async () => {
    const { id, items: [a, b, c], people: [owner] } = await makeList(1, 3);
    await ok(placeLast(owner, id, [a, b]));
    const before = await places(owner, id);
    const removing = await openTransaction(`delete from public.watchlist_items where id in ('${b}', '${c}')`);
    expect(await refusal(place(owner, id, a, null))).toBe(TRY_AGAIN);
    expect(await places(owner, id)).toEqual(before);
    await removing.commit();
    expect(await refusal(place(owner, id, a, b))).toBe(AFTER_GONE);

    // A movie without a place yet.
    const [movie_id] = await makeMovies(1);
    const added = (await ok(owner.client.from('watchlist_items')
      .insert({ movie_id, watchlist_id: id }).select('id').single()))!.id;
    const again = await openTransaction(`delete from public.watchlist_items where id = '${added}'`);
    expect(await refusal(place(owner, id, added, a))).toBe(TRY_AGAIN);
    expect(await refusal(placeLast(owner, id, [added]))).toBe(TRY_AGAIN);
    await again.commit();

    // The other way around, the removal waits and takes the new place along.
    const removed = await together(
      actingAs(owner, `public.place_own_watchlist_item('${id}', '${a}', null)`),
      () => owner.client.from('watchlist_items').delete().eq('id', a),
    );
    expect(removed.error).toBeNull();
    expect(stored(id)).toBe(0);
  }, 60_000);

  it('refuses someone who was removed while they waited', async () => {
    const { id, items: [a], people: [owner, editor] } = await makeList(2, 1);
    expect(await refusal(together(
      `delete from public.watchlist_memberships where watchlist_id = '${id}' and user_id = '${editor.id}'`,
      () => place(editor, id, a, null),
    ))).toBe(DENIED);
    expect(stored(id)).toBe(0);
    expect(await order(owner, id)).toEqual([]);
  }, 60_000);

  it('leaves nothing behind when an account is deleted during a change', async () => {
    const { id, items: [a], people: [owner, editor] } = await makeList(2, 1);
    const { error } = await together(
      actingAs(editor, `public.place_own_watchlist_item('${id}', '${a}', null)`),
      () => admin.auth.admin.deleteUser(editor.id),
    );
    expect(error).toBeNull();
    expect(stored(id)).toBe(0);
    expect(await ok(everyones(owner, id))).toBeNull();
  }, 60_000);
});
