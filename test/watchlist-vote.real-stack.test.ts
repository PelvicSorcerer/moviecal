/**
 * MOV-714: names, tonight's vote and tonight's pick on a shared list, called the way a
 * signed-in person's client can. For two people at the same moment, psql holds one
 * transaction open. Lane: real-stack (npm run lane:real-stack)
 */
import { spawn, spawnSync } from 'node:child_process';
import { randomInt, randomUUID } from 'node:crypto';

import { createClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { Database, WatchlistVoteAnswer } from '../src/lib/supabase/database';

const { NEXT_PUBLIC_SUPABASE_URL: url = '', NEXT_PUBLIC_SUPABASE_ANON_KEY: anonKey = '' } = process.env;
if (!/^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):54321\/?$/.test(url)) {
  throw new Error('MOV-714 real-stack tests require local Supabase.');
}

const DATABASE = 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const PSQL_ARGS = [DATABASE, '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1'];
const hasPsql = spawnSync('psql', ['--version']).status === 0;

const options = { auth: { autoRefreshToken: false, persistSession: false } };
const admin = createClient<Database>(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, options);
type User = { id: string; email: string; client: ReturnType<typeof createClient<Database>> };

const [DENIED, INVALID, TRY_AGAIN] = ['42501', '22023', '55P03'];
const [OVER, ALL_FINISHED, NOT_ALL_FINISHED, UNANSWERED] = ['MC007', 'MC008', 'MC009', 'MC010'];

const users = new Set<string>();
const movieIds: number[] = [];

async function makeUser(): Promise<User> {
  const runId = randomUUID();
  const credentials = { email: `rs-mov714-${runId}@moviecal.test`, password: `Moviecal-${runId}-Aa1!` };
  const id = (await ok(admin.auth.admin.createUser({ ...credentials, email_confirm: true }))).user!.id;
  users.add(id);
  const client = createClient<Database>(url, anonKey, options);
  expect((await client.auth.signInWithPassword(credentials)).error).toBeNull();
  return { client, email: credentials.email, id };
}

/** The value a call returned. Fails the test if it was refused. */
async function ok<T>(call: PromiseLike<{ data: T; error: unknown }>): Promise<T> {
  const { data, error } = await call;
  expect(error).toBeNull();
  return data;
}

/** The error code of a call that must be refused. */
const refusal = async (call: PromiseLike<{ error: { code: string } | null }>) => (await call).error?.code;

const deleteAccount = async (user: User) => (await admin.auth.admin.deleteUser(user.id)).error;

/** A shared list, its members in the order they joined, and their membership ids. */
async function makeList(count: number, movieCount = 2) {
  const people = await Promise.all(Array.from({ length: count }, makeUser));
  const movies = (await ok(admin.from('movies').insert(Array.from({ length: movieCount }, () => ({
    tmdb_id: 1_500_000_000 + randomInt(100_000_000), title: 'MOV-714', release_date: '2020-05-14',
  }))).select('id')))!.map((row) => row.id);
  movieIds.push(...movies);
  const id = (await ok(admin.from('watchlists')
    .insert({ kind: 'shared', name: 'MOV-714', owner_user_id: people[0].id }).select('id').single()))!.id;
  const places = [(await ok(admin.from('watchlist_memberships').select('id').eq('watchlist_id', id).single()))!.id];
  for (const person of people.slice(1)) places.push(await addMember(id, person));
  await ok(admin.from('watchlist_items').insert(movies.map((movie_id) => ({ movie_id, watchlist_id: id }))));
  return { id, movies, people, places };
}

const addMember = async (watchlist_id: string, user: User, accepted_at: string | null = new Date().toISOString()) =>
  (await ok(admin.from('watchlist_memberships')
    .insert({ accepted_at, role: 'editor', user_id: user.id, watchlist_id }).select('id').single()))!.id;
const leave = (list: string, user: User) => ok(admin.from('watchlist_memberships')
  .delete().eq('watchlist_id', list).eq('user_id', user.id));
const takeOff = (list: string, movie_id: number) => ok(admin.from('watchlist_items')
  .delete().eq('watchlist_id', list).eq('movie_id', movie_id));

type Answers = Record<string, WatchlistVoteAnswer>;
const people = ({ client }: User, target_watchlist_id: string) => client.rpc('shared_list_people', { target_watchlist_id });
const setName = ({ client }: User, target_watchlist_id: string, member_name: string) =>
  client.rpc('set_watchlist_member_name', { member_name, target_watchlist_id });
const begin = ({ client }: User, target_watchlist_id: string, asked_membership_ids: string[], target_movie_ids: number[]) =>
  client.rpc('start_watchlist_vote', { asked_membership_ids, target_movie_ids, target_watchlist_id });
const read = ({ client }: User, target_watchlist_id: string) => client.rpc('read_watchlist_vote', { target_watchlist_id });
const answer = ({ client }: User, target_vote_id: string, new_answers: Answers) =>
  client.rpc('save_watchlist_vote_answers', { new_answers, target_vote_id });
const finish = ({ client }: User, target_vote_id: string) => client.rpc('finish_watchlist_vote', { target_vote_id });
const add = ({ client }: User, target_vote_id: string, target_movie_ids: number[]) =>
  client.rpc('add_watchlist_vote_movies', { target_movie_ids, target_vote_id });
const end = ({ client }: User, target_vote_id: string) => client.rpc('end_watchlist_vote', { target_vote_id });
const pick = ({ client }: User, target_watchlist_id: string, target_movie_id: number) =>
  client.rpc('set_watchlist_pick', { target_movie_id, target_watchlist_id });
const readPick = ({ client }: User, target_watchlist_id: string) => client.rpc('read_watchlist_pick', { target_watchlist_id });

/** A list with an open vote on all its movies, by its first people. */
async function makeVote(voters: number, others = 0, movieCount = 2) {
  const list = await makeList(voters + others, movieCount);
  const [vote] = (await ok(begin(list.people[0], list.id, list.places.slice(1, voters), list.movies)))!;
  expect(vote.started).toBe(true);
  return { ...list, vote: vote.vote_id };
}

/** Answers for the movies in order, then finishes. */
async function vote(user: User, id: string, movies: number[], ...answers: WatchlistVoteAnswer[]) {
  await ok(answer(user, id, Object.fromEntries(answers.map((value, index) => [movies[index], value]))));
  await ok(finish(user, id));
}

const totalsFor = async (user: User, list: string) =>
  (await ok(read(user, list)))!.movies.map(({ totals }) => totals && [totals.yes, totals.fine, totals.no]);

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

/** A statement run as a signed-in person, inside openTransaction(). */
const actingAs = (user: User, call: string) => `
  select set_config('request.jwt.claims', '{"sub":"${user.id}","role":"authenticated"}', true);
  set local role authenticated;
  select ${call}`;

beforeAll(() => {
  if (process.env.CI) expect(hasPsql, 'the real-stack lane needs psql').toBe(true);
});

afterAll(async () => {
  for (const id of users) await admin.auth.admin.deleteUser(id);
  if (movieIds.length) await admin.from('movies').delete().in('id', movieIds);
}, 60_000);

describe('names on a shared list — real database', () => {
  it('lets each person set only their own, and shows no account', async () => {
    const { id, people: [ana, ben], places } = await makeList(2);
    const invited = await makeUser();
    await addMember(id, invited, null);
    for (const bad of ['', ' \n ', 'x'.repeat(41), null as never]) {
      expect(await refusal(setName(ana, id, bad))).toBe(INVALID);
    }
    await ok(setName(ana, id, 'Annie'));
    await ok(setName(ana, id, '  Ana \n B '));

    const seen = await ok(people(ben, id));
    expect(seen).toEqual([
      { display_name: 'Ana B', is_you: false, membership_id: places[0] },
      { display_name: null, is_you: true, membership_id: places[1] },
    ]);
    expect(JSON.stringify(seen)).not.toMatch(new RegExp(`${ana.id}|${ana.email}`));
    expect(await refusal(ben.client.from('watchlist_member_names').select('display_name'))).toBe(DENIED);
  }, 60_000);

  it('drops the name with the place, also when the owner gives the place to someone else', async () => {
    const { id, people: [ana, ben], places } = await makeList(2);
    const eve = await makeUser();
    await ok(setName(ben, id, 'Ben'));
    await ok(ana.client.from('watchlist_memberships').update({ user_id: eve.id }).eq('id', places[1]));
    expect((await ok(people(eve, id)))!.map((row) => row.display_name)).toEqual([null, null]);
    await leave(id, eve);
    await addMember(id, ben);
    expect((await ok(people(ben, id)))!.map((row) => row.display_name)).toEqual([null, null]);
  }, 60_000);
});

describe("tonight's vote — real database", () => {
  it('keeps answers private until everyone has finished, then gives totals only', async () => {
    const { id, movies, people: [ana, ben, cat], places, vote: voteId } = await makeVote(3);
    await ok(setName(ana, id, 'Ana'));
    await vote(ana, voteId, movies, 'yes', 'no');
    await ok(answer(ben, voteId, { [movies[0]]: 'fine' }));

    expect(await ok(read(ben, id))).toEqual({
      everyone_finished: false, id: voteId, started_at: expect.any(String), you_are_in_it: true,
      movies: [
        { movie_id: movies[0], totals: null, your_answer: 'fine' },
        { movie_id: movies[1], totals: null, your_answer: null },
      ],
      people: [
        { display_name: 'Ana', finished: true, is_you: false, membership_id: places[0] },
        { display_name: null, finished: false, is_you: true, membership_id: places[1] },
        { display_name: null, finished: false, is_you: false, membership_id: places[2] },
      ],
    });

    // Finishing needs every answer, and can be repeated. An answer can change until all have.
    expect(await refusal(finish(ben, voteId))).toBe(UNANSWERED);
    await vote(ben, voteId, movies, 'fine', 'no');
    await ok(answer(ben, voteId, { [movies[1]]: 'fine' }));
    await ok(finish(ben, voteId));
    expect(await totalsFor(ana, id)).toEqual([null, null]);
    await vote(cat, voteId, movies, 'yes', 'yes');

    const result = await ok(read(cat, id));
    expect(result!.everyone_finished).toBe(true);
    expect(result!.movies).toEqual([
      { movie_id: movies[0], totals: { fine: 1, no: 0, yes: 2 }, your_answer: 'yes' },
      { movie_id: movies[1], totals: { fine: 1, no: 1, yes: 1 }, your_answer: 'yes' },
    ]);
    expect(JSON.stringify(result)).not.toMatch(new RegExp([ana, ben].flatMap((user) => [user.id, user.email]).join('|')));
    expect(await refusal(answer(ana, voteId, { [movies[0]]: 'no' }))).toBe(ALL_FINISHED);
  }, 60_000);

  it('lets no client read a table, and not even the server read answers', async () => {
    const { people: [ana] } = await makeVote(2);
    for (const table of ['watchlist_votes', 'watchlist_vote_people', 'watchlist_picks'] as const) {
      expect(await refusal(ana.client.from(table).select('*'))).toBe(DENIED);
    }
    expect(await refusal(admin.from('watchlist_vote_people').select('answers' as 'user_id'))).toBe(DENIED);
    await ok(admin.from('watchlist_vote_people').select('vote_id, membership_id, user_id, finished_at').limit(1));
  }, 60_000);

  it('refuses everyone who was not asked, and tells outsiders nothing', async () => {
    const { id, movies, people: [ana, ben, other, former], places, vote: voteId } = await makeVote(2, 2);
    const [outsider, invited] = await Promise.all([makeUser(), makeUser()]);
    await addMember(id, invited, null);
    await leave(id, former);

    for (const user of [outsider, invited, former]) {
      for (const list of [id, randomUUID()]) {
        for (const call of [
          people(user, list), setName(user, list, 'Eve'), read(user, list), readPick(user, list),
          begin(user, list, places, movies), pick(user, list, movies[0]),
        ]) expect(await refusal(call)).toBe(DENIED);
      }
    }
    for (const user of [outsider, invited, former, other]) {
      for (const target of [voteId, randomUUID()]) {
        for (const call of [answer(user, target, { [movies[0]]: 'no' }), finish(user, target), add(user, target, movies)]) {
          expect(await refusal(call)).toBe(DENIED);
        }
        expect(await ok(end(user, target))).toBe(false);
      }
    }

    // On the list but not asked: who is voting, and nothing about the movies.
    await vote(ana, voteId, movies, 'yes', 'yes');
    await vote(ben, voteId, movies, 'yes', 'yes');
    const seen = await ok(read(other, id));
    expect(seen).toMatchObject({ everyone_finished: true, movies: [], you_are_in_it: false });
    expect(seen!.people).toHaveLength(2);

    // A personal list has no vote.
    const own = (await ok(admin.rpc('ensure_personal_watchlist_for_user', { target_user_id: ana.id })))!;
    expect(await refusal(read(ana, own))).toBe(DENIED);
    const anon = createClient<Database>(url, anonKey, options);
    expect(await refusal(anon.rpc('read_watchlist_vote', { target_watchlist_id: id }))).toBe(DENIED);
  }, 90_000);

  it('gives nothing to someone who is handed a voter\'s place', async () => {
    const { id, movies, people: [ana, ben, cat], places, vote: voteId } = await makeVote(3);
    const eve = await makeUser();
    await vote(ben, voteId, movies, 'no', 'yes');
    await ok(ana.client.from('watchlist_memberships').update({ user_id: eve.id }).eq('id', places[1]));

    expect(await ok(read(eve, id))).toBeNull();
    expect(await refusal(finish(eve, voteId))).toBe(DENIED);
    expect(await refusal(answer(cat, voteId, { [movies[0]]: 'yes' }))).toBe(OVER);
  }, 60_000);

  it('opens no totals when the owner changes a place for a moment', async () => {
    const { id, movies, people: [ana, ben, cat], places, vote: voteId } = await makeVote(3);
    const eve = await makeUser();
    const change = (values: { accepted_at?: string | null; user_id?: string }) =>
      ok(ana.client.from('watchlist_memberships').update(values).eq('id', places[2]));
    for (const user of [ana, ben]) await vote(user, voteId, movies, 'yes', 'no');
    for (const catHasFinished of [false, true]) {
      if (catHasFinished) await vote(cat, voteId, movies, 'yes', 'no');
      for (const values of [{ accepted_at: null }, { user_id: eve.id }]) {
        await change(values);
        expect(await ok(read(ana, id))).toBeNull();
        await change({ accepted_at: new Date().toISOString(), user_id: cat.id });
      }
      expect(await totalsFor(ana, id)).toEqual(catHasFinished ? [[3, 0, 0], [0, 0, 3]] : [null, null]);
    }
  }, 60_000);

  it('refuses people and movies that are not on the list, and bad answers', async () => {
    const { id, movies, people: [ana], places } = await makeList(2);
    const elsewhere = await makeList(2);
    const invited = await addMember(id, await makeUser(), null);
    for (const asked of [[], [places[0]], [invited], [places[1], invited], [elsewhere.places[1]], [randomUUID()]]) {
      expect(await refusal(begin(ana, id, asked, movies))).toBe(INVALID);
    }
    for (const offered of [[], [movies[0], elsewhere.movies[0]], [0], [null as never], null as never]) {
      expect(await refusal(begin(ana, id, [places[1]], offered))).toBe(INVALID);
    }
    expect(await ok(read(ana, id))).toBeNull();
    expect(await refusal(pick(ana, id, elsewhere.movies[0]))).toBe(INVALID);

    // In the order given, each once.
    const [{ vote_id: voteId }] = (await ok(begin(ana, id, [places[1]], [movies[1], movies[0], movies[1]])))!;
    expect((await ok(read(ana, id)))!.movies.map((row) => row.movie_id)).toEqual([movies[1], movies[0]]);
    for (const bad of [{ [movies[0]]: 'maybe' }, { [movies[0]]: null }, { x: 'yes' }, ['yes'], 'yes', null]) {
      expect(await refusal(answer(ana, voteId, bad as never))).toBe(INVALID);
    }
    // One that isn't in the vote is skipped.
    await ok(answer(ana, voteId, { [elsewhere.movies[0]]: 'yes', [movies[0]]: 'yes' }));
    expect((await ok(read(ana, id)))!.movies.map((row) => row.your_answer)).toEqual([null, 'yes']);
  }, 60_000);

  it('has one vote at a time, and ending it deletes the answers', async () => {
    const { id, movies, people: [ana, ben, cat], places, vote: voteId } = await makeVote(2, 1);
    expect(await ok(begin(cat, id, [places[0]], [movies[0]]))).toEqual([{ started: false, vote_id: voteId }]);
    expect((await ok(read(ana, id)))!.people).toHaveLength(2);

    await ok(answer(ana, voteId, { [movies[0]]: 'no' }));
    expect(await ok(end(ben, voteId))).toBe(true);
    expect(await ok(end(ben, voteId))).toBe(false);
    expect(await ok(read(ana, id))).toBeNull();
    expect(await ok(admin.from('watchlist_vote_people').select('vote_id').eq('vote_id', voteId))).toEqual([]);
    expect((await ok(begin(cat, id, [places[0]], movies)))![0].started).toBe(true);
    expect((await ok(read(ana, id)))!.movies[0].your_answer).toBeNull();
  }, 60_000);

  it('adds movies once everyone has finished, and keeps the earlier answers', async () => {
    const { id, movies, people: [ana, ben], places } = await makeList(2, 4);
    const [{ vote_id: voteId }] = (await ok(begin(ana, id, [places[1]], movies.slice(0, 2))))!;
    await vote(ana, voteId, movies, 'no', 'yes');
    expect(await refusal(add(ana, voteId, [movies[2]]))).toBe(NOT_ALL_FINISHED);
    await vote(ben, voteId, movies, 'no', 'no');

    expect(await refusal(add(ana, voteId, [movies[2], 0]))).toBe(INVALID);
    await ok(add(ana, voteId, [movies[1], movies[2]]));
    await ok(add(ana, voteId, [movies[1], movies[2]]));
    expect(await refusal(add(ben, voteId, [movies[3]]))).toBe(NOT_ALL_FINISHED);
    const open = await ok(read(ana, id));
    expect(open!.everyone_finished).toBe(false);
    expect(open!.people.map((row) => row.finished)).toEqual([false, false]);
    expect(open!.movies.map((row) => [row.your_answer, row.totals])).toEqual([['no', null], ['yes', null], [null, null]]);

    expect(await refusal(finish(ana, voteId))).toBe(UNANSWERED);
    for (const user of [ana, ben]) await vote(user, voteId, [movies[2]], 'yes');
    expect(await totalsFor(ben, id)).toEqual([[0, 0, 2], [1, 0, 1], [2, 0, 0]]);
  }, 60_000);

  it('drops a movie that is taken off the list, also when it comes back', async () => {
    const { id, movies, people: [ana, ben], vote: voteId } = await makeVote(2);
    await vote(ana, voteId, movies, 'no', 'yes');
    await takeOff(id, movies[0]);
    await ok(answer(ben, voteId, { [movies[0]]: 'yes', [movies[1]]: 'yes' }));
    await ok(finish(ben, voteId));
    await ok(admin.from('watchlist_items').insert({ movie_id: movies[0], watchlist_id: id }));
    expect((await ok(read(ana, id)))!.movies)
      .toEqual([{ movie_id: movies[1], totals: { fine: 0, no: 0, yes: 2 }, your_answer: 'yes' }]);
  }, 60_000);

  it('stops waiting for someone who leaves, and ends below two people', async () => {
    const { id, movies, people: [ana, ben, cat], places, vote: voteId } = await makeVote(3);
    await vote(ana, voteId, movies, 'yes', 'no');
    await vote(ben, voteId, movies, 'yes', 'fine');
    await ok(answer(cat, voteId, { [movies[0]]: 'no' }));
    await leave(id, cat);
    expect(await totalsFor(ana, id)).toEqual([[2, 0, 0], [0, 1, 1]]);
    expect(await ok(admin.from('watchlist_vote_people').select('vote_id').eq('membership_id', places[2]))).toEqual([]);

    // Joining again is a new place, which wasn't asked.
    await addMember(id, cat);
    expect(await refusal(finish(cat, voteId))).toBe(DENIED);
    await leave(id, ben);
    expect(await ok(read(ana, id))).toBeNull();
    expect(await refusal(finish(ana, voteId))).toBe(OVER);
    expect((await ok(begin(ana, id, [(await ok(people(ana, id)))![1].membership_id], movies)))![0].started).toBe(true);
  }, 60_000);

  it('goes on after the owner deletes their account and the list is handed over', async () => {
    const { id, movies, people: [ana, ben, cat], vote: voteId } = await makeVote(3);
    for (const user of [ana, ben]) await vote(user, voteId, movies, 'yes', 'no');
    await ok(pick(ana, id, movies[1]));
    expect(await deleteAccount(ana)).toBeNull();
    expect((await ok(admin.from('watchlists').select('owner_user_id').eq('id', id).single()))!.owner_user_id).toBe(ben.id);

    await vote(cat, voteId, movies, 'fine', 'fine');
    expect(await totalsFor(ben, id)).toEqual([[1, 1, 0], [0, 1, 1]]);
    expect(await ok(readPick(ben, id)))
      .toEqual([{ movie_id: movies[1], picked_at: expect.any(String), picked_by_membership_id: null }]);
    // Deleting the list still works, with a vote on it.
    await ok(ben.client.from('watchlists').delete().eq('id', id));
    expect(await ok(admin.from('watchlist_votes').select('id').eq('id', voteId))).toEqual([]);
  }, 60_000);

  it("keeps one pick, without a vote too, until a new vote starts", async () => {
    const { id, movies, people: [ana, ben], places } = await makeList(2);
    expect(await ok(readPick(ana, id))).toEqual([]);
    await ok(pick(ana, id, movies[0]));
    await ok(pick(ben, id, movies[1]));
    expect(await ok(readPick(ana, id)))
      .toEqual([{ movie_id: movies[1], picked_at: expect.any(String), picked_by_membership_id: places[1] }]);
    await takeOff(id, movies[1]);
    expect(await ok(readPick(ana, id))).toEqual([]);

    await ok(pick(ana, id, movies[0]));
    const [{ vote_id: voteId }] = (await ok(begin(ana, id, [places[1]], [movies[0]])))!;
    expect(await ok(readPick(ana, id))).toEqual([]);
    // Ending the vote leaves the pick that came out of it.
    await ok(pick(ana, id, movies[0]));
    expect(await ok(end(ana, voteId))).toBe(true);
    expect(await ok(readPick(ben, id))).toHaveLength(1);
  }, 60_000);

  describe.skipIf(!hasPsql)('with psql', () => {
    it('is over after 12 hours, and so is a pick', async () => {
      const { id, movies, people: [ana], places, vote: voteId } = await makeVote(2);
      await ok(pick(ana, id, movies[0]));
      const age = (time: string) => psql(`
        update public.watchlist_votes set started_at = now() - interval '${time}' where id = '${voteId}';
        update public.watchlist_picks set picked_at = now() - interval '${time}' where watchlist_id = '${id}';`);
      age('11 hours 59 minutes');
      expect(await ok(read(ana, id))).not.toBeNull();
      expect(await ok(readPick(ana, id))).toHaveLength(1);

      age('12 hours');
      expect(await ok(read(ana, id))).toBeNull();
      expect(await ok(readPick(ana, id))).toEqual([]);
      expect(await refusal(answer(ana, voteId, { [movies[0]]: 'yes' }))).toBe(OVER);
      expect(await refusal(add(ana, voteId, movies))).toBe(OVER);
      expect(await ok(end(ana, voteId))).toBe(false);
      expect((await ok(begin(ana, id, [places[1]], movies)))![0]).toMatchObject({ started: true });
    }, 60_000);

    it('makes one vote when two people start at the same moment', async () => {
      const { id, movies, people: [ana, ben], places } = await makeList(2);
      const open = await openTransaction(actingAs(ana,
        `vote_id from public.start_watchlist_vote('${id}', '{${places[1]}}', '{${movies[0]}}')`));
      const second = Promise.resolve(begin(ben, id, [places[0]], [movies[1]]));
      await open.blocks();
      await open.commit();
      const [{ started, vote_id: voteId }] = (await ok(second))!;
      expect(started).toBe(false);
      expect(await ok(read(ana, id))).toMatchObject({ id: voteId, movies: [{ movie_id: movies[0] }] });
    }, 60_000);

    it('counts two people who finish at the same moment', async () => {
      const { id, movies, people: [ana, ben], vote: voteId } = await makeVote(2);
      for (const user of [ana, ben]) await ok(answer(user, voteId, { [movies[0]]: 'yes', [movies[1]]: 'no' }));
      const open = await openTransaction(actingAs(ana, `public.finish_watchlist_vote('${voteId}')`));
      const second = Promise.resolve(finish(ben, voteId));
      await open.blocks();
      await open.commit();
      await ok(second);
      expect(await totalsFor(ana, id)).toEqual([[2, 0, 0], [0, 0, 2]]);
    }, 60_000);

    it.each([
      ['someone leaves', (list: string, user: User) =>
        `delete from public.watchlist_memberships where watchlist_id = '${list}' and user_id = '${user.id}'`],
      ['an account is deleted', (_list: string, user: User) => `delete from auth.users where id = '${user.id}'`],
    ])('never waits while %s', async (_what, statement) => {
      const { id, movies, people: [ana, ben, cat], vote: voteId } = await makeVote(3);
      await vote(ana, voteId, movies, 'yes', 'yes');
      await ok(answer(cat, voteId, { [movies[0]]: 'yes', [movies[1]]: 'yes' }));
      const open = await openTransaction(statement(id, ben));
      for (const call of [finish, end]) expect(await refusal(call(cat, voteId))).toBe(TRY_AGAIN);
      await open.commit();
      await ok(finish(cat, voteId));
      expect(await totalsFor(ana, id)).toEqual([[2, 0, 0], [2, 0, 0]]);
    }, 60_000);

    it.each(['leaving', 'deleting the account', 'deleting the list', 'taking a movie off'])(
      'lets %s go through while someone answers', async (how) => {
        const { id, movies, people: [ana, ben, cat], vote: voteId } = await makeVote(3);
        const open = await openTransaction(actingAs(ben,
          `public.save_watchlist_vote_answers('${voteId}', '{"${movies[0]}": "no"}')`));
        const going = Promise.resolve<unknown>({
          leaving: () => leave(id, ben),
          'deleting the account': () => deleteAccount(ben),
          'deleting the list': () => ok(admin.from('watchlists').delete().eq('id', id)),
          'taking a movie off': () => takeOff(id, movies[0]),
        }[how]!());
        // Taking a movie off never waits for a vote.
        await (how === 'taking a movie off' ? going : open.blocks());
        await open.commit();
        expect(await going).toBeNull();
        if (how === 'deleting the list') expect(await refusal(read(ana, id))).toBe(DENIED);
        else expect((await ok(read(cat, id)))!.people).toHaveLength(how === 'taking a movie off' ? 3 : 2);
      }, 60_000);
  });
});
