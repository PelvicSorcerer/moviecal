/**
 * MOV-733: the owner's choice of who can change the list order, made and tested the way a
 * signed-in person's client can. For two people at the same moment, psql holds one
 * transaction open, so the order is certain.
 * Lane: real-stack (npm run lane:real-stack)
 */
import { spawn, spawnSync } from 'node:child_process';
import { randomInt, randomUUID } from 'node:crypto';

import { createClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { Database } from '../src/lib/supabase/database';

const { NEXT_PUBLIC_SUPABASE_URL: url = '', NEXT_PUBLIC_SUPABASE_ANON_KEY: anonKey = '' } = process.env;
if (!/^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):54321\/?$/.test(url)) {
  throw new Error('MOV-733 real-stack tests require local Supabase.');
}

const DATABASE = 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const PSQL_ARGS = [DATABASE, '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1'];
const hasPsql = spawnSync('psql', ['--version']).status === 0;

const options = { auth: { autoRefreshToken: false, persistSession: false } };
const admin = createClient<Database>(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, options);
type User = { id: string; client: ReturnType<typeof createClient<Database>> };

const [DENIED, INVALID] = ['42501', '22023'];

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
  const credentials = { email: `rs-mov733-${runId}@moviecal.test`, password: `Moviecal-${runId}-Aa1!` };
  const id = (await ok(admin.auth.admin.createUser({ ...credentials, email_confirm: true }))).user!.id;
  users.add(id);
  const client = createClient<Database>(url, anonKey, options);
  expect((await client.auth.signInWithPassword(credentials)).error).toBeNull();
  return { client, id };
}

async function makeMovies(count: number) {
  const ids = (await ok(admin.from('movies').insert(Array.from({ length: count }, () => ({
    tmdb_id: 1_800_000_000 + randomInt(100_000_000), title: 'MOV-733', release_date: '2020-05-14',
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
    .insert({ kind: 'shared', name: 'MOV-733', owner_user_id: people[0].id }).select('id').single()))!.id;
  for (const person of people.slice(1)) await addMember(id, person);
  const items: string[] = [];
  for (const movie_id of await makeMovies(movieCount)) {
    items.push((await ok(people[0].client.from('watchlist_items')
      .insert({ movie_id, watchlist_id: id }).select('id').single()))!.id);
  }
  return { id, items, people };
}

const place = ({ client }: User, target_watchlist_id: string, target_item_id: string, after_item_id: string | null, roughly?: boolean) =>
  client.rpc('place_watchlist_item', { after_item_id, roughly, target_item_id, target_watchlist_id });
const placeLast = ({ client }: User, target_watchlist_id: string, target_item_ids: string[]) =>
  client.rpc('place_watchlist_items_last', { target_item_ids, target_watchlist_id });
const unplace = ({ client }: User, target_watchlist_id: string, target_item_id: string) =>
  client.rpc('unplace_watchlist_item', { target_item_id, target_watchlist_id });
const clear = ({ client }: User, target_watchlist_id: string) => client.rpc('clear_list_order', { target_watchlist_id });
const canChange = ({ client }: User, target_watchlist_id: string) =>
  ok(client.rpc('can_change_list_order', { target_watchlist_id }));

const setOnlyOwner = ({ client }: User, target_watchlist_id: string, only_owner: boolean) =>
  client.rpc('set_only_owner_orders', { only_owner, target_watchlist_id });
const onlyOwner = async (list: string) =>
  (await ok(admin.from('watchlists').select('only_owner_orders').eq('id', list).single()))!.only_owner_orders;

/** Every row of the list, placed ones first. */
const rows = async (list: string) => (await ok(admin.from('watchlist_items')
  .select('id, position, placed_at, placed_roughly').eq('watchlist_id', list)
  .order('position', { nullsFirst: false }).order('id')))!;
const order = async (list: string) => (await rows(list)).filter((row) => row.position !== null).map((row) => row.id);

/** The code each way of changing the order is refused with, or undefined where it isn't. */
const tryAll = async (user: User, list: string, [a, b]: string[]) => [
  await refusal(place(user, list, b, null)),
  await refusal(place(user, list, a, b, true)),
  await refusal(placeLast(user, list, [a, b])),
  await refusal(unplace(user, list, a)),
  await refusal(clear(user, list)),
];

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

describe('who can change the list order — real database', () => {
  it('starts with everyone who can edit the list', async () => {
    const { id, items, people: [owner, editor] } = await makeList();
    expect(await onlyOwner(id)).toBe(false);
    for (const person of [owner, editor]) {
      expect(await canChange(person, id)).toBe(true);
      expect(await tryAll(person, id, items)).toEqual(Array(5).fill(undefined));
    }
  }, 60_000);

  it('keeps everyone else out of an arranged list with "only the owner", and lets them back in', async () => {
    const { id, items, people: [owner, editor, other] } = await makeList(3);
    const [a, b, c, d] = items;
    await ok(placeLast(editor, id, [c, a, b]));
    const before = await rows(id);

    await ok(setOnlyOwner(owner, id, true));
    await ok(setOnlyOwner(owner, id, true));
    expect(await onlyOwner(id)).toBe(true);
    for (const person of [editor, other]) {
      expect(await canChange(person, id)).toBe(false);
      expect(await tryAll(person, id, items)).toEqual(Array(5).fill(DENIED));
    }
    // Switching and the refusals left the order alone, also when each movie was placed.
    expect(await rows(id)).toEqual(before);

    expect(await canChange(owner, id)).toBe(true);
    await ok(place(owner, id, d, c));
    expect(await order(id)).toEqual([c, d, a, b]);

    const arranged = await rows(id);
    await ok(setOnlyOwner(owner, id, false));
    expect(await rows(id)).toEqual(arranged);
    await ok(place(editor, id, b, null));
    expect(await order(id)).toEqual([b, c, d, a]);
  }, 60_000);

  it('lets only the owner make the first arrangement, and clear it', async () => {
    const { id, items, people: [owner, editor] } = await makeList();
    await ok(setOnlyOwner(owner, id, true));
    expect(await tryAll(editor, id, items)).toEqual(Array(5).fill(DENIED));
    expect(await order(id)).toEqual([]);
    expect(await tryAll(owner, id, items)).toEqual(Array(5).fill(undefined));
  }, 60_000);

  it('still lets others add, import and remove movies, and never place one by hand', async () => {
    const { id, items: [a, b, c, d], people: [owner, editor] } = await makeList();
    await ok(placeLast(owner, id, [a, b, c]));
    await ok(setOnlyOwner(owner, id, true));
    const items = () => editor.client.from('watchlist_items');
    const [first, ...imported] = await makeMovies(4);

    const added = (await ok(items().insert({ movie_id: first, watchlist_id: id }).select('*').single()))!;
    const more = (await ok(items().insert(imported.map((movie_id) => ({ movie_id, watchlist_id: id }))).select('*')))!;
    expect(more).toHaveLength(3);
    for (const row of [added, ...more]) expect(row).toMatchObject({ placed_at: null, position: null });
    await ok(items().delete().eq('id', b));
    expect(await order(id)).toEqual([a, c]);

    for (const value of [{ position: 9 }, { position: null }, { placed_at: null }, { placed_roughly: true }]) {
      expect(await refusal(items().update(value as never).eq('id', a))).toBe(DENIED);
      expect(await refusal(items().upsert({ id: d, movie_id: first, watchlist_id: id, ...value } as never))).toBe(DENIED);
    }
    expect(await order(id)).toEqual([a, c]);
  }, 60_000);

  it('leaves everyone their own order', async () => {
    const { id, items: [a, b, c], people: [owner, editor] } = await makeList(2, 3);
    const own = async () => (await ok(editor.client.from('watchlist_own_places')
      .select('item_id').eq('watchlist_id', id).order('position')))!.map((row) => row.item_id);
    const place = (person: User, target_item_id: string, after_item_id: string | null) =>
      ok(person.client.rpc('place_own_watchlist_item', { after_item_id, target_item_id, target_watchlist_id: id }));
    await place(editor, a, null);
    await ok(setOnlyOwner(owner, id, true));
    expect(await own()).toEqual([a]);

    await place(editor, b, null);
    await ok(editor.client.rpc('place_own_watchlist_items_last', { target_item_ids: [c], target_watchlist_id: id }));
    expect(await own()).toEqual([b, a, c]);
    await place(owner, c, null);
    expect(await ok(editor.client.rpc('read_everyones_list_order', { target_watchlist_id: id })))
      .toMatchObject({ order_count: 2, people_count: 2 });
    await ok(editor.client.rpc('unplace_own_watchlist_item', { target_item_id: a, target_watchlist_id: id }));
    await ok(editor.client.rpc('clear_own_list_order', { target_watchlist_id: id }));
    expect(await own()).toEqual([]);
    expect(await order(id)).toEqual([]);
  }, 60_000);

  it('passes the choice, and the order, to a new owner alone', async () => {
    const { id, items, people: [owner, next, other] } = await makeList(3);
    await ok(placeLast(owner, id, items));
    await ok(setOnlyOwner(owner, id, true));
    const before = await rows(id);

    expect((await admin.auth.admin.deleteUser(owner.id)).error).toBeNull();
    users.delete(owner.id);
    expect(await onlyOwner(id)).toBe(true);
    expect(await rows(id)).toEqual(before);

    expect(await canChange(other, id)).toBe(false);
    expect(await refusal(clear(other, id))).toBe(DENIED);
    expect(await refusal(setOnlyOwner(other, id, false))).toBe(DENIED);
    expect(await canChange(next, id)).toBe(true);
    await ok(place(next, id, items[3], null));
    await ok(setOnlyOwner(next, id, false));
    expect(await canChange(other, id)).toBe(true);
  }, 60_000);
});

describe('who can change the choice — real database', () => {
  it('is only the owner, with one answer for everyone else, also for no list', async () => {
    const { id, people: [owner, editor] } = await makeList(2, 1);
    const [invited, outsider] = [await makeUser(), await makeUser()];
    await addMember(id, invited, null);
    const signedOut = { client: createClient<Database>(url, anonKey, options), id: '' };

    for (const start of [false, true]) {
      await ok(setOnlyOwner(owner, id, start));
      for (const person of [editor, invited, outsider]) {
        const { error } = await setOnlyOwner(person, id, !start);
        expect(error).toMatchObject({ code: DENIED });
        expect((await setOnlyOwner(person, randomUUID(), !start)).error).toEqual(error);
        expect((await setOnlyOwner(person, id, null as never)).error).toEqual(error);
      }
      for (const client of [signedOut, { client: admin, id: '' }]) {
        expect(await refusal(setOnlyOwner(client, id, !start))).toBe(DENIED);
      }
      expect(await onlyOwner(id)).toBe(start);
    }
    expect(await refusal(setOnlyOwner(owner, id, null as never))).toBe(INVALID);
    expect(await onlyOwner(id)).toBe(true);
  }, 60_000);

  it('cannot be reached by hand, while renaming still works', async () => {
    const { id, people: [owner, editor] } = await makeList(2, 1);
    await ok(setOnlyOwner(owner, id, true));
    const lists = () => editor.client.from('watchlists');
    expect(await refusal(lists().update({ only_owner_orders: false }).eq('id', id))).toBe(DENIED);
    expect(await refusal(lists().update({ name: 'Mine', only_owner_orders: false }).eq('id', id))).toBe(DENIED);
    expect(await refusal(lists().update({ owner_user_id: editor.id }).eq('id', id))).toBe(DENIED);
    expect(await refusal(lists().upsert({
      id, kind: 'shared', name: 'Mine', only_owner_orders: false, owner_user_id: editor.id,
    }))).toBe(DENIED);
    // Nor by taking the owner's role, or the list away.
    expect((await editor.client.from('watchlist_memberships').update({ role: 'owner' })
      .eq('watchlist_id', id).eq('user_id', editor.id).select('id')).data ?? []).toEqual([]);
    expect(await ok(lists().delete().eq('id', id).select('id'))).toEqual([]);

    await ok(lists().update({ name: 'Renamed' }).eq('id', id));
    expect(await ok(admin.from('watchlists').select('name, only_owner_orders, owner_user_id').eq('id', id).single()))
      .toEqual({ name: 'Renamed', only_owner_orders: true, owner_user_id: owner.id });
    expect(await canChange(editor, id)).toBe(false);
  }, 60_000);

  it.runIf(hasPsql)('stays closed to an editor even with an update right on the column', async () => {
    const { id, people: [, editor] } = await makeList(2, 1);
    const { stderr } = spawnSync('psql', PSQL_ARGS, { encoding: 'utf8', input: `begin;
      grant update (only_owner_orders) on table public.watchlists to authenticated;
      ${actingAs(editor, '1')};
      update public.watchlists set only_owner_orders = true where id = '${id}';
      rollback;` });
    expect(stderr).toContain('an accepted editor may update only the shared watchlist name');
    expect(await onlyOwner(id)).toBe(false);
  }, 60_000);

  it('is not there for a personal list, whose owner can still arrange it', async () => {
    const [ana, ben] = [await makeUser(), await makeUser()];
    const list = (await ok(ana.client.rpc('ensure_personal_watchlist_for_user', { target_user_id: ana.id })))!;
    expect(await refusal(setOnlyOwner(ana, list, true))).toBe(INVALID);
    expect(await refusal(setOnlyOwner(ben, list, true))).toBe(DENIED);
    expect(await refusal(admin.from('watchlists').update({ only_owner_orders: true }).eq('id', list))).toBe('23514');
    expect(await onlyOwner(list)).toBe(false);
    expect(await canChange(ana, list)).toBe(true);
    expect(await canChange(ben, list)).toBe(false);
  }, 60_000);
});

describe.runIf(hasPsql)('at the same moment — real database', () => {
  it('refuses a move that waited while the owner chose "only the owner"', async () => {
    const { id, items: [a, b], people: [owner, editor] } = await makeList(2, 2);
    await ok(placeLast(owner, id, [a, b]));
    const before = await rows(id);
    expect(await refusal(together(
      actingAs(owner, `public.set_only_owner_orders('${id}', true)`),
      () => place(editor, id, b, null),
    ))).toBe(DENIED);
    expect(await rows(id)).toEqual(before);
  }, 60_000);

  it('keeps a move that came first, and then the choice', async () => {
    const { id, items: [a, b], people: [owner, editor] } = await makeList(2, 2);
    await ok(placeLast(owner, id, [a, b]));
    await ok(together(
      actingAs(editor, `public.place_watchlist_item('${id}', '${b}', null)`),
      () => setOnlyOwner(owner, id, true),
    ));
    expect(await order(id)).toEqual([b, a]);
    expect(await canChange(editor, id)).toBe(false);
  }, 60_000);

  it('refuses an editor without waiting for the list', async () => {
    const { id, people: [, editor] } = await makeList(2, 1);
    const holding = await openTransaction(`select 1 from public.watchlists where id = '${id}' for update`);
    expect(await refusal(setOnlyOwner(editor, id, true))).toBe(DENIED);
    await holding.commit();
  }, 60_000);
});
