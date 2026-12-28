/**
 * MOV-706: a list's own order, changed the way a signed-in person's client can. For two
 * people at the same moment, psql holds one transaction open, so the order is certain.
 * Lane: real-stack (npm run lane:real-stack)
 */
import { spawn, spawnSync } from 'node:child_process';
import { randomInt, randomUUID } from 'node:crypto';

import { createClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { Database } from '../src/lib/supabase/database';

const { NEXT_PUBLIC_SUPABASE_URL: url = '', NEXT_PUBLIC_SUPABASE_ANON_KEY: anonKey = '' } = process.env;
if (!/^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):54321\/?$/.test(url)) {
  throw new Error('MOV-706 real-stack tests require local Supabase.');
}

const DATABASE = 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const PSQL_ARGS = [DATABASE, '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1'];
const hasPsql = spawnSync('psql', ['--version']).status === 0;

const options = { auth: { autoRefreshToken: false, persistSession: false } };
const admin = createClient<Database>(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, options);
type User = { id: string; client: ReturnType<typeof createClient<Database>> };

const [DENIED, INVALID, NOT_ON_LIST, AFTER_GONE] = ['42501', '22023', 'MC011', 'MC012'];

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
  const credentials = { email: `rs-mov706-${runId}@moviecal.test`, password: `Moviecal-${runId}-Aa1!` };
  const id = (await ok(admin.auth.admin.createUser({ ...credentials, email_confirm: true }))).user!.id;
  users.add(id);
  const client = createClient<Database>(url, anonKey, options);
  expect((await client.auth.signInWithPassword(credentials)).error).toBeNull();
  return { client, id };
}

async function makeMovies(count: number) {
  const ids = (await ok(admin.from('movies').insert(Array.from({ length: count }, () => ({
    tmdb_id: 1_600_000_000 + randomInt(100_000_000), title: 'MOV-706', release_date: '2020-05-14',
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
    .insert({ kind: 'shared', name: 'MOV-706', owner_user_id: people[0].id }).select('id').single()))!.id;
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

/** Every row of the list, placed ones first. */
const rows = async (list: string) => (await ok(admin.from('watchlist_items')
  .select('id, position, placed_at, placed_roughly').eq('watchlist_id', list)
  .order('position', { nullsFirst: false }).order('id')))!;
const order = async (list: string) => (await rows(list)).filter((row) => row.position !== null).map((row) => row.id);
const details = async (list: string) => new Map((await rows(list)).map(({ id, ...row }) => [id, row]));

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

describe('placing movies — real database', () => {
  it('starts with nothing placed, and places only the movie that was placed', async () => {
    const { id, items: [a, b, c, d], people: [owner, editor] } = await makeList();
    for (const row of await rows(id)) {
      expect(row).toMatchObject({ placed_at: null, placed_roughly: false, position: null });
    }

    await ok(place(editor, id, c, null));
    expect(await order(id)).toEqual([c]);
    const placed = (await details(id)).get(c)!;
    expect(Math.abs(Date.parse(placed.placed_at!) - Date.now())).toBeLessThan(60_000);
    expect(placed.placed_roughly).toBe(false);

    // Up, down, to the top, next to each other, and in between.
    await ok(place(owner, id, a, c));
    await ok(place(owner, id, b, c));
    expect(await order(id)).toEqual([c, b, a]);
    await ok(place(editor, id, d, null));
    expect(await order(id)).toEqual([d, c, b, a]);
    await ok(place(editor, id, d, b));
    expect(await order(id)).toEqual([c, b, d, a]);
    await ok(place(editor, id, a, c));
    expect(await order(id)).toEqual([c, a, b, d]);
    await ok(place(editor, id, c, d));
    expect(await order(id)).toEqual([a, b, d, c]);
  }, 60_000);

  it('works on a personal list, for its owner alone', async () => {
    const [ana, ben] = [await makeUser(), await makeUser()];
    const list = await ok(ana.client.rpc('ensure_personal_watchlist_for_user', { target_user_id: ana.id }));
    const [movie_id] = await makeMovies(1);
    const item = (await ok(ana.client.from('watchlist_items')
      .insert({ movie_id, watchlist_id: list! }).select('id').single()))!.id;
    expect(await refusal(place(ben, list!, item, null))).toBe(DENIED);
    await ok(place(ana, list!, item, null));
    expect(await order(list!)).toEqual([item]);
  }, 60_000);

  it('changes only when and how surely for a movie put in the spot it has', async () => {
    const { id, items: [a, b, c, d], people: [owner] } = await makeList(1);
    await ok(placeLast(owner, id, [a, b, c, d]));
    // Leaves a gap between a and c, which is still the same spot.
    await ok(unplace(owner, id, b));
    const before = await details(id);

    await ok(place(owner, id, c, a, true));
    let after = await details(id);
    expect(after.get(c)).toMatchObject({ placed_roughly: true, position: before.get(c)!.position });
    expect(Date.parse(after.get(c)!.placed_at!)).toBeGreaterThan(Date.parse(before.get(c)!.placed_at!));
    for (const other of [a, b, d]) expect(after.get(other)).toEqual(before.get(other));

    // Being passed keeps both; placing it again without saying so clears the flag.
    await ok(place(owner, id, d, a));
    expect((await details(id)).get(c)).toMatchObject({
      placed_at: after.get(c)!.placed_at, placed_roughly: true,
    });
    await ok(place(owner, id, c, d));
    after = await details(id);
    expect(after.get(c)!.placed_roughly).toBe(false);
    expect(await order(id)).toEqual([a, d, c]);
  }, 60_000);

  it('places several after the last one, whatever ids it gets', async () => {
    const { id, items: [a, b, c, d], people: [owner] } = await makeList(1);
    const other = await makeList(1, 1);
    await ok(place(owner, id, b, null));
    const before = (await details(id)).get(b);

    const messy = [d, other.items[0], b, randomUUID(), a, d, null as never];
    expect(await ok(placeLast(owner, id, messy))).toBe(2);
    expect(await order(id)).toEqual([b, d, a]);
    expect((await details(id)).get(b)).toEqual(before);
    expect((await details(id)).get(c)!.position).toBeNull();
    expect(await order(other.id)).toEqual([]);

    expect(await ok(placeLast(owner, id, []))).toBe(0);
    expect(await refusal(placeLast(owner, id, null as never))).toBe(INVALID);
  }, 60_000);

  it('puts a movie back, and clears the order for everyone', async () => {
    const { id, items: [a, b, c, d], people: [owner, editor] } = await makeList();
    await ok(placeLast(owner, id, [a, b, c, d]));
    await ok(place(owner, id, b, a, true));
    await ok(unplace(editor, id, b));
    await ok(unplace(editor, id, b));
    expect(await order(id)).toEqual([a, c, d]);
    expect((await details(id)).get(b)).toEqual({ placed_at: null, placed_roughly: false, position: null });

    await ok(clear(editor, id));
    await ok(clear(editor, id));
    const seen = await ok(owner.client.from('watchlist_items')
      .select('position, placed_at, placed_roughly').eq('watchlist_id', id));
    expect(seen).toEqual(Array(4).fill({ placed_at: null, placed_roughly: false, position: null }));
  }, 60_000);

  it('refuses a movie or a neighbour that is not there, and changes nothing', async () => {
    const { id, items: [a, b, c, d], people: [owner] } = await makeList(1);
    const other = await makeList(1, 1);
    await ok(placeLast(owner, id, [a, b, c]));
    await ok(owner.client.from('watchlist_items').delete().eq('id', b));
    const before = await rows(id);

    expect(await refusal(place(owner, id, c, b))).toBe(AFTER_GONE);
    expect(await refusal(place(owner, id, a, d))).toBe(AFTER_GONE);
    expect(await refusal(place(owner, id, a, other.items[0]))).toBe(AFTER_GONE);
    expect(await refusal(place(owner, id, b, a))).toBe(NOT_ON_LIST);
    expect(await refusal(place(owner, id, other.items[0], a))).toBe(NOT_ON_LIST);
    expect(await refusal(unplace(owner, id, b))).toBe(NOT_ON_LIST);
    expect(await refusal(place(owner, id, a, a))).toBe(INVALID);
    // A call that lost its neighbour fails instead of moving the movie to the top.
    expect(await refusal(place(owner, id, c, undefined as never))).toBe('PGRST202');
    expect(await rows(id)).toEqual(before);
  }, 60_000);

  it('keeps the rest of an arranged list as it was when movies come, go, or the owner leaves', async () => {
    const { id, items: [a, b, c, d], people: [owner, editor] } = await makeList();
    await ok(placeLast(owner, id, [d, c, b, a]));
    await ok(owner.client.from('watchlist_items').delete().eq('id', c));
    const [movie_id] = await makeMovies(1);
    const added = (await ok(editor.client.from('watchlist_items')
      .insert({ movie_id, watchlist_id: id }).select('*').single()))!;
    expect(added).toMatchObject({ placed_at: null, placed_roughly: false, position: null });
    expect(await order(id)).toEqual([d, b, a]);

    expect((await admin.auth.admin.deleteUser(owner.id)).error).toBeNull();
    expect(await order(id)).toEqual([d, b, a]);
    await ok(place(editor, id, added.id, d));
    expect(await order(id)).toEqual([d, added.id, b, a]);
  }, 60_000);
});

describe('who can change the order — real database', () => {
  it('gives an invitee, a former member and an outsider one answer, also for no list', async () => {
    const { id, items: [a, b], people: [owner, former] } = await makeList(2, 2);
    const [invited, outsider] = [await makeUser(), await makeUser()];
    await addMember(id, invited, null);
    await ok(placeLast(former, id, [a, b]));
    await ok(admin.from('watchlist_memberships').delete().eq('watchlist_id', id).eq('user_id', former.id));
    const before = await rows(id);
    expect(await canChange(owner, id)).toBe(true);

    for (const person of [invited, former, outsider]) {
      const answers = await Promise.all([id, randomUUID()].map(async (list) => [
        await canChange(person, list),
        ...(await Promise.all([
          place(person, list, b, null), place(person, list, b, b), placeLast(person, list, [a]),
          placeLast(person, list, null as never), unplace(person, list, a), clear(person, list),
        ])).map(({ error }) => error),
      ]));
      expect(answers[0]).toEqual(answers[1]);
      expect(answers[0][0]).toBe(false);
      for (const error of answers[0].slice(1)) expect(error).toMatchObject({ code: DENIED });
    }

    const signedOut = { client: createClient<Database>(url, anonKey, options), id: '' };
    expect(await refusal(clear(signedOut, id))).toBe(DENIED);
    expect(await refusal(clear({ client: admin, id: '' }, id))).toBe(DENIED);
    expect(await refusal(owner.client.rpc('lock_list_order' as never, { target_watchlist_id: id } as never))).toBe(DENIED);
    expect(await rows(id)).toEqual(before);
  }, 60_000);

  it.runIf(hasPsql)('refuses an outsider without waiting for the list', async () => {
    const { id } = await makeList(1, 1);
    const outsider = await makeUser();
    const holding = await openTransaction(`select 1 from public.watchlists where id = '${id}' for update`);
    expect(await refusal(clear(outsider, id))).toBe(DENIED);
    await holding.commit();
  }, 60_000);
});

describe('direct writes — real database', () => {
  it('refuses a place, and allows everything an editor could do before', async () => {
    const { id, items: [a, b], people: [, editor] } = await makeList(2, 2);
    const items = () => editor.client.from('watchlist_items');
    const [movie_id, another] = await makeMovies(2);
    const values = [{ position: 1 }, { placed_at: new Date().toISOString() }, { placed_roughly: true }];
    for (const value of [...values, { ...values[0], ...values[1] }]) {
      expect(await refusal(items().update(value as never).eq('id', a))).toBe(DENIED);
      expect(await refusal(items().insert({ movie_id, watchlist_id: id, ...value } as never))).toBe(DENIED);
      expect(await refusal(items().upsert({ id: a, movie_id, watchlist_id: id, ...value } as never))).toBe(DENIED);
    }
    expect(await order(id)).toEqual([]);

    const added = (await ok(items().insert({
      added_at: '2026-01-01T00:00:00Z', id: randomUUID(), movie_id, user_id: null, watchlist_id: id,
    }).select('*').single()))!;
    await ok(items().update({ added_at: '2026-01-02T00:00:00Z' }).eq('id', added.id));
    await ok(items().upsert({ movie_id, watchlist_id: id, added_at: '2026-01-03T00:00:00Z' },
      { onConflict: 'watchlist_id,movie_id' }));
    await ok(items().update({ movie_id: another }).eq('id', b));
    expect(await ok(items().select('added_at').eq('id', added.id).single()))
      .toEqual({ added_at: '2026-01-03T00:00:00+00:00' });
    await ok(items().delete().eq('id', added.id));
    expect((await rows(id)).map((row) => row.id).sort()).toEqual([a, b].sort());
  }, 60_000);

  it('takes the place away from a row that becomes another movie or goes to another list', async () => {
    const { id, items: [a, b, c], people: [owner] } = await makeList(1, 3);
    const other = (await ok(admin.from('watchlists')
      .insert({ kind: 'shared', name: 'MOV-706', owner_user_id: owner.id }).select('id').single()))!.id;
    await ok(placeLast(owner, id, [a, b, c]));
    await ok(place(owner, id, b, a, true));
    const [movie_id] = await makeMovies(1);

    await ok(owner.client.from('watchlist_items').update({ movie_id }).eq('id', b));
    await ok(owner.client.from('watchlist_items').update({ watchlist_id: other }).eq('id', a));
    const unplaced = { placed_at: null, placed_roughly: false, position: null };
    expect((await details(id)).get(b)).toEqual(unplaced);
    expect((await details(other)).get(a)).toEqual(unplaced);

    // Another change to the row leaves its place alone.
    await ok(owner.client.from('watchlist_items').update({ added_at: '2026-01-02T00:00:00Z' }).eq('id', c));
    expect(await order(id)).toEqual([c]);
  }, 60_000);
});

describe.runIf(hasPsql)('at the same moment — real database', () => {
  it('leaves one order with every movie once when two people start with all', async () => {
    const { id, items: [a, b, c, d], people: [owner, editor] } = await makeList();
    const placed = await together(
      actingAs(owner, `public.place_watchlist_items_last('${id}', array['${a}','${b}','${c}','${d}']::uuid[])`),
      () => placeLast(editor, id, [d, c, b, a]),
    );
    expect(placed).toMatchObject({ data: 0, error: null });
    expect(await order(id)).toEqual([a, b, c, d]);
  }, 60_000);

  it('keeps two moves of different movies', async () => {
    const { id, items: [a, b, c, d], people: [owner, editor] } = await makeList();
    await ok(placeLast(owner, id, [a, b, c, d]));
    const second = await together(
      actingAs(owner, `public.place_watchlist_item('${id}', '${d}', null)`),
      () => place(editor, id, a, c),
    );
    expect(second.error).toBeNull();
    expect(await order(id)).toEqual([d, b, c, a]);
  }, 60_000);

  it('fails cleanly when the neighbour, or the movie, is removed meanwhile', async () => {
    const { id, items: [a, b, c, d], people: [owner] } = await makeList(1);
    await ok(placeLast(owner, id, [a, b, c, d]));
    const remove = (item: string) => `delete from public.watchlist_items where id = '${item}'`;
    expect(await refusal(together(remove(c), () => place(owner, id, a, c)))).toBe(AFTER_GONE);
    expect(await order(id)).toEqual([a, b, d]);
    expect(await refusal(together(remove(d), () => place(owner, id, d, a)))).toBe(NOT_ON_LIST);
    expect(await order(id)).toEqual([a, b]);
  }, 60_000);

  it('refuses someone who was removed while they waited', async () => {
    const { id, items: [a], people: [owner, editor] } = await makeList(2, 1);
    expect(await refusal(together(`
      select 1 from public.watchlists where id = '${id}' for update;
      delete from public.watchlist_memberships where watchlist_id = '${id}' and user_id = '${editor.id}'
    `, () => place(editor, id, a, null)))).toBe(DENIED);
    expect(await canChange(owner, id)).toBe(true);
    expect(await order(id)).toEqual([]);
  }, 60_000);

  it('lets a movie be added while the order changes', async () => {
    const { id, items: [a], people: [owner, editor] } = await makeList(2, 1);
    const holding = await openTransaction(actingAs(owner, `public.place_watchlist_item('${id}', '${a}', null)`));
    const [movie_id] = await makeMovies(1);
    await ok(editor.client.from('watchlist_items').insert({ movie_id, watchlist_id: id }));
    await holding.commit();
    expect(await order(id)).toEqual([a]);
  }, 60_000);
});
