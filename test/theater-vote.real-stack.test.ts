/**
 * MOV-775: a vote for a theater, near a ZIP code, with showings that run out. Votes for
 * home are in watchlist-vote.real-stack.test.ts, which didn't change.
 * Lane: real-stack (npm run lane:real-stack)
 */
import { spawnSync } from 'node:child_process';
import { randomInt, randomUUID } from 'node:crypto';

import { createClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { Database, WatchlistVoteAnswer, WatchlistVoteShowing } from '../src/lib/supabase/database';

const { NEXT_PUBLIC_SUPABASE_URL: url = '', NEXT_PUBLIC_SUPABASE_ANON_KEY: anonKey = '' } = process.env;
if (!/^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):54321\/?$/.test(url)) {
  throw new Error('MOV-775 real-stack tests require local Supabase.');
}

const PSQL_ARGS = ['postgresql://postgres:postgres@127.0.0.1:54322/postgres', '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1'];
const hasPsql = spawnSync('psql', ['--version']).status === 0;
const options = { auth: { autoRefreshToken: false, persistSession: false } };
const admin = createClient<Database>(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, options);
type User = { id: string; client: ReturnType<typeof createClient<Database>> };
type StartArgs = Database['public']['Functions']['start_watchlist_vote']['Args'];

const [DENIED, INVALID, UNANSWERED, RAN_OUT] = ['42501', '22023', 'MC010', 'MC013'];
const ZIP = '72712';
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

const users: string[] = [];
const movieIds: number[] = [];

/** The value a call returned. Fails the test if it was refused. */
async function ok<T>(call: PromiseLike<{ data: T; error: unknown }>): Promise<T> {
  const { data, error } = await call;
  expect(error).toBeNull();
  return data;
}

/** The code of a refusal, which must never repeat the ZIP code. */
async function refusal(call: PromiseLike<{ error: { code: string } | null }>) {
  const { error } = await call;
  expect(JSON.stringify(error)).not.toContain(ZIP);
  return error?.code;
}

async function makeUser(): Promise<User> {
  const runId = randomUUID();
  const credentials = { email: `rs-mov775-${runId}@moviecal.test`, password: `Moviecal-${runId}-Aa1!` };
  const id = (await ok(admin.auth.admin.createUser({ ...credentials, email_confirm: true }))).user!.id;
  users.push(id);
  const client = createClient<Database>(url, anonKey, options);
  expect((await client.auth.signInWithPassword(credentials)).error).toBeNull();
  return { client, id };
}

const dayFromNow = (days: number) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);

function showing(minutesFromNow: number, changes: Partial<WatchlistVoteShowing> = {}): WatchlistVoteShowing {
  return {
    booking_url: 'https://tickets.example/1', city: 'Rogers', distance_miles: 4.2, format: 'IMAX',
    source: 'api-cinema', starts_at: new Date(Date.now() + minutesFromNow * MINUTE).toISOString(),
    starts_at_local: '2026-12-31T19:30', theater_name: 'Towne Cinema', ...changes,
  };
}

/** A shared list of three people. The first two are the ones who vote. */
async function makeList(movieCount = 3) {
  const people = await Promise.all([makeUser(), makeUser(), makeUser()]);
  const movies = (await ok(admin.from('movies').insert(Array.from({ length: movieCount }, () => ({
    release_date: '2026-12-01', title: 'MOV-775', tmdb_id: 1_600_000_000 + randomInt(100_000_000),
  }))).select('id')))!.map((row) => row.id);
  movieIds.push(...movies);
  const id = (await ok(admin.from('watchlists')
    .insert({ kind: 'shared', name: 'MOV-775', owner_user_id: people[0].id }).select('id').single()))!.id;
  await ok(admin.from('watchlist_memberships').insert(people.slice(1).map((person) => ({
    accepted_at: new Date().toISOString(), role: 'editor' as const, user_id: person.id, watchlist_id: id,
  }))));
  await ok(admin.from('watchlist_items').insert(movies.map((movie_id) => ({ movie_id, watchlist_id: id }))));
  const memberships = (await ok(admin.from('watchlist_memberships').select('id, user_id').eq('watchlist_id', id)))!;
  const places = people.map((person) => memberships.find((row) => row.user_id === person.id)!.id);
  return { id, movies, people, places };
}
type List = Awaited<ReturnType<typeof makeList>>;

const showingsFor = (movies: number[], ...showings: WatchlistVoteShowing[]) =>
  Object.fromEntries(movies.map((movie) => [movie, showings]));

/** Starts a theater vote by the first two people, unless `changes` says otherwise. */
const begin = (list: List, movies: number[], changes: Partial<StartArgs> = {}, by = list.people[0]) =>
  by.client.rpc('start_watchlist_vote', {
    asked_membership_ids: list.places.slice(0, 2), movie_showings: showingsFor(movies, showing(60)), near_zip: ZIP,
    target_movie_ids: movies, target_watchlist_id: list.id, vote_day: dayFromNow(0), vote_place: 'theater', ...changes,
  });
const read = (user: User, list: List) => user.client.rpc('read_watchlist_vote', { target_watchlist_id: list.id });
const answer = (user: User, target_vote_id: string, new_answers: Record<string, WatchlistVoteAnswer>) =>
  user.client.rpc('save_watchlist_vote_answers', { new_answers, target_vote_id });
const finish = (user: User, target_vote_id: string) => user.client.rpc('finish_watchlist_vote', { target_vote_id });
const add = (user: User, target_vote_id: string, movies: number[], movie_showings?: Record<string, WatchlistVoteShowing[]>) =>
  user.client.rpc('add_watchlist_vote_movies', { movie_showings, target_movie_ids: movies, target_vote_id });
const pick = (user: User, list: List, target_movie_id: number) =>
  user.client.rpc('set_watchlist_pick', { target_movie_id, target_watchlist_id: list.id });

async function makeVote(movieCount = 3, offered = movieCount) {
  const list = await makeList(movieCount);
  const [vote] = (await ok(begin(list, list.movies.slice(0, offered))))!;
  expect(vote.started).toBe(true);
  return { ...list, vote: vote.vote_id };
}

function psql(input: string) {
  const { stderr, stdout } = spawnSync('psql', PSQL_ARGS, { encoding: 'utf8', input });
  expect(stderr).toBe('');
  return stdout.trim();
}

/** Lets the last showing of these movies start, by the database's own clock. */
function runOut(voteId: string, movies: number[]) {
  psql(`update public.watchlist_votes as votes set showings = votes.showings || (
      select jsonb_object_agg(items.id::text, (
        select jsonb_agg(given.showing || jsonb_build_object('starts_at', clock_timestamp()))
        from jsonb_array_elements(votes.showings -> items.id::text) as given (showing)))
      from public.watchlist_items as items
      where items.id = any (votes.item_ids) and items.movie_id in (${movies.join()}))
    where votes.id = '${voteId}';`);
}

beforeAll(() => {
  if (process.env.CI) expect(hasPsql, 'the real-stack lane needs psql').toBe(true);
});

afterAll(async () => {
  for (const id of users) await admin.auth.admin.deleteUser(id);
  if (movieIds.length) await admin.from('movies').delete().in('id', movieIds);
}, 60_000);

describe('a theater vote — real database', () => {
  it('gives the place, ZIP code and showings to the people asked, and only the place to the rest', async () => {
    const list = await makeList(1);
    const [ana, ben, cat] = list.people;
    const [late, soon] = [showing(120, { city: null, distance_miles: null, format: ' ' }), showing(30)];
    await ok(begin(list, list.movies, { movie_showings: showingsFor(list.movies, late, showing(-1), soon) }));

    for (const user of [ana, ben]) {
      const vote = (await ok(read(user, list)))!;
      expect(vote).toMatchObject({ day: dayFromNow(0), place: 'theater', ran_out: 0, zip: ZIP });
      // Only those still ahead, soonest first, and tidied.
      expect(vote.movies[0].showings!.map((row) => ({ ...row, starts_at: new Date(row.starts_at).toISOString() })))
        .toEqual([soon, { ...late, format: null }]);
    }

    const seen = (await ok(read(cat, list)))!;
    expect(seen).toMatchObject({ movies: [], place: 'theater', you_are_in_it: false });
    expect(Object.keys(seen)).not.toEqual(expect.arrayContaining(['zip']));
    expect(JSON.stringify(seen)).not.toMatch(/zip|"day"|ran_out|showings|Towne/);

    // Nobody reads the table, and the server reads all but where.
    expect(await refusal(ana.client.from('watchlist_votes').select('zip' as 'id'))).toBe(DENIED);
    for (const column of ['zip', 'day', 'showings', '*']) {
      expect(await refusal(admin.from('watchlist_votes').select(column as 'id').eq('watchlist_id', list.id))).toBe(DENIED);
    }
    expect(await ok(admin.from('watchlist_votes').select('place').eq('watchlist_id', list.id)))
      .toEqual([{ place: 'theater' }]);
  }, 60_000);

  it('never starts without a ZIP code, today, and a showing ahead for each movie', async () => {
    const list = await makeList(2);
    const [first, second] = list.movies;
    const only = (...showings: WatchlistVoteShowing[]) => ({ movie_showings: showingsFor([first], ...showings) });
    const refused: Partial<StartArgs>[] = [
      { near_zip: undefined }, { near_zip: '7271' }, { near_zip: `${ZIP}\n` }, { near_zip: `${ZIP}-1234` },
      { vote_day: undefined }, { vote_day: dayFromNow(2) }, { vote_day: dayFromNow(-2) },
      { vote_place: 'cinema' as never }, { vote_place: null as never },
      { movie_showings: undefined }, { movie_showings: [] as never }, { movie_showings: {} },
      only(), only(showing(-1)), only({} as never), only('x' as never),
      { movie_showings: { [first]: showing(60) as never } },
      { movie_showings: showingsFor([second], showing(60)) },
      only(...Array.from({ length: 1001 }, () => showing(60))),
      ...[
        { starts_at: '2099-12-31T19:30:00' }, { starts_at: '2099-02-30T19:30:00Z' }, { starts_at: 'infinity' },
        { starts_at: '2099-12-31T19:30:00+99:00' }, { starts_at_local: '2026-12-31T19:30Z' },
        { starts_at_local: '2026-13-31T19:30' }, { theater_name: ' ' }, { theater_name: 'x'.repeat(121) },
        { city: 'x'.repeat(81) }, { format: 'x'.repeat(81) }, { source: '' }, { source: null as never },
        { distance_miles: -1 }, { distance_miles: '4' as never }, { booking_url: 'javascript:alert(1)' },
        { booking_url: 'http://tickets.example' }, { booking_url: `https://${'x'.repeat(2000)}` }, { zip: ZIP } as never,
      ].map((changes) => only(showing(60), showing(60, changes))),
    ];
    for (const changes of refused) {
      expect(await refusal(begin(list, [first], changes)), JSON.stringify(changes).slice(0, 200)).toBe(INVALID);
    }
    // One of two movies without a showing stops both.
    expect(await refusal(begin(list, list.movies, only(showing(60))))).toBe(INVALID);
    expect(await ok(read(list.people[0], list))).toBeNull();
  }, 60_000);

  it('keeps all of that out of a vote for home', async () => {
    const list = await makeList(2);
    const home = { movie_showings: undefined, near_zip: undefined, vote_day: undefined, vote_place: 'home' } as const;
    for (const extra of [
      { near_zip: ZIP }, { vote_day: dayFromNow(0) }, { movie_showings: showingsFor(list.movies, showing(60)) },
    ]) {
      for (const vote_place of ['home', undefined] as const) {
        expect(await refusal(begin(list, list.movies, { ...home, ...extra, vote_place }))).toBe(INVALID);
      }
    }
    const [{ started, vote_id: voteId }] = (await ok(begin(list, [list.movies[0]], home)))!;
    expect(started).toBe(true);
    expect(Object.keys((await ok(read(list.people[0], list)))!).sort())
      .toEqual(['everyone_finished', 'id', 'movies', 'people', 'started_at', 'you_are_in_it']);
    expect(await ok(admin.from('watchlist_votes').select('place').eq('id', voteId))).toEqual([{ place: 'home' }]);

    for (const user of list.people.slice(0, 2)) {
      await ok(answer(user, voteId, { [list.movies[0]]: 'yes' }));
      await ok(finish(user, voteId));
    }
    const extended = showingsFor([list.movies[1]], showing(60));
    expect(await refusal(add(list.people[0], voteId, [list.movies[1]], extended))).toBe(INVALID);
    await ok(add(list.people[0], voteId, [list.movies[1]]));
  }, 60_000);

  it('opens the vote there is, whichever place the second person wants', async () => {
    const list = await makeVote();
    for (const vote_place of ['home', 'theater'] as const) {
      expect(await ok(begin(list, list.movies, { near_zip: '10001', vote_place }, list.people[1])))
        .toEqual([{ started: false, vote_id: list.vote }]);
    }
    expect((await ok(read(list.people[0], list)))!.zip).toBe(ZIP);
  }, 60_000);

  it('is extended only with movies that have a showing ahead', async () => {
    const list = await makeVote(4, 1);
    const [ana, ben] = list.people;
    const [first, second, third] = list.movies;
    for (const user of [ana, ben]) {
      await ok(answer(user, list.vote, { [first]: 'yes' }));
      await ok(finish(user, list.vote));
    }
    for (const showings of [undefined, {}, showingsFor([second], showing(-1)), showingsFor([third], showing(60))]) {
      expect(await refusal(add(ana, list.vote, [second], showings))).toBe(INVALID);
    }
    expect((await ok(read(ana, list)))!.everyone_finished).toBe(true);

    await ok(add(ana, list.vote, [second], showingsFor([second], showing(90))));
    // Again, because its answer got lost.
    await ok(add(ana, list.vote, [second], showingsFor([second], showing(90))));
    const vote = (await ok(read(ben, list)))!;
    expect(vote).toMatchObject({ everyone_finished: false, zip: ZIP });
    expect(vote.movies.map((row) => [row.movie_id, row.your_answer, row.showings!.length]))
      .toEqual([[first, 'yes', 1], [second, null, 1]]);
  }, 60_000);

  describe.skipIf(!hasPsql)('with psql', () => {
    it('drops a movie from everything once its last showing has started', async () => {
      const list = await makeVote();
      const [ana, ben, cat] = list.people;
      const [first, second, third] = list.movies;
      await ok(answer(ana, list.vote, { [first]: 'yes', [second]: 'no' }));
      runOut(list.vote, [first, third]);

      const open = (await ok(read(ana, list)))!;
      expect(open.ran_out).toBe(2);
      expect(open.movies.map((row) => row.movie_id)).toEqual([second]);

      // Not needed to finish, and an answer for it is skipped.
      expect(await refusal(finish(ben, list.vote))).toBe(UNANSWERED);
      await ok(answer(ben, list.vote, { [first]: 'no', [second]: 'yes', [third]: 'no' }));
      expect(psql(`select count(*) from public.watchlist_vote_people as people, jsonb_object_keys(people.answers)
        where people.vote_id = '${list.vote}' and people.user_id = '${ben.id}';`)).toBe('1');
      for (const user of [ana, ben]) await ok(finish(user, list.vote));
      expect((await ok(read(ben, list)))!).toMatchObject({
        everyone_finished: true, ran_out: 2, movies: [{ movie_id: second, totals: { fine: 0, no: 1, yes: 1 } }],
      });

      // Nobody on the list can pick it now, whether or not they were asked.
      for (const user of [ana, cat]) expect(await refusal(pick(user, list, first))).toBe(RAN_OUT);
      await ok(pick(cat, list, second));
      // Taken off the list, it is no longer counted. Without the vote, anything can be picked.
      await ok(admin.from('watchlist_items').delete().eq('watchlist_id', list.id).eq('movie_id', third));
      expect((await ok(read(ana, list)))!.ran_out).toBe(1);
      await ok(ana.client.rpc('end_watchlist_vote', { target_vote_id: list.vote }));
      await ok(pick(ana, list, first));
    }, 60_000);

    it('goes by the last showing, and by the moment rather than the theater\'s clock', async () => {
      const list = await makeList(1);
      const started = showing(-1, { starts_at_local: '2099-12-31T23:59' });
      // Two seconds from now, written with another offset.
      const instant = Date.now() + 2_000;
      const next = showing(0, {
        starts_at: new Date(instant - 6 * 60 * MINUTE).toISOString().replace('Z', '-06:00'),
        starts_at_local: '2020-01-01T00:00',
      });
      await ok(begin(list, list.movies, { movie_showings: showingsFor(list.movies, started, next) }));
      expect((await ok(read(list.people[0], list)))!.movies[0].showings).toHaveLength(1);
      await expect.poll(async () => (await ok(read(list.people[0], list)))!.ran_out, { interval: 200, timeout: 10_000 }).toBe(1);
      expect(Date.now()).toBeGreaterThanOrEqual(instant - 100);
    }, 60_000);

    it('can still be read, finished and ended when every movie ran out', async () => {
      const list = await makeVote();
      const [ana, ben] = list.people;
      runOut(list.vote, list.movies);
      expect((await ok(read(ana, list)))!).toMatchObject({ everyone_finished: false, movies: [], ran_out: 3, zip: ZIP });
      await ok(finish(ana, list.vote));
      expect((await ok(read(ben, list)))!.people.map((row) => row.finished).sort()).toEqual([false, true]);
      expect(await ok(ben.client.rpc('end_watchlist_vote', { target_vote_id: list.vote }))).toBe(true);
      // The ZIP code goes with it.
      expect(psql(`select count(*) from public.watchlist_votes where watchlist_id = '${list.id}';`)).toBe('0');
    }, 60_000);

    it('gives way to a new vote when every movie ran out, also from someone who was not asked', async () => {
      const list = await makeVote();
      const [ana, , cat] = list.people;
      runOut(list.vote, list.movies.slice(1));
      expect((await ok(begin(list, list.movies, {}, cat)))![0].started).toBe(false);
      runOut(list.vote, list.movies);
      const [next] = (await ok(cat.client.rpc('start_watchlist_vote', {
        asked_membership_ids: [list.places[0]], target_movie_ids: list.movies, target_watchlist_id: list.id,
      })))!;
      expect(next.started).toBe(true);
      expect(psql(`select id || ' ' || place || ' ' || coalesce(zip, 'none') from public.watchlist_votes
        where watchlist_id = '${list.id}';`)).toBe(`${next.vote_id} home none`);
      expect((await ok(read(ana, list)))!.movies).toHaveLength(3);
    }, 60_000);

    it('keeps the vote when movies are added just before a new one would replace it', async () => {
      const list = await makeVote(1);
      // The first look finds every movie run out, and the one under the lock doesn't.
      // Nothing waits between the two, so a stand-in plays both, and is rolled back.
      const started = psql(`begin;
        create or replace function public.is_watchlist_vote_under_way(target_vote_id uuid) returns boolean
          language plpgsql volatile set search_path = '' as $$ begin
            if current_setting('mov775.looked', true) = 'yes' then return true; end if;
            perform set_config('mov775.looked', 'yes', true);
            return false;
          end $$;
        select set_config('request.jwt.claims', '{"sub":"${list.people[0].id}","role":"authenticated"}', true);
        set local role authenticated;
        select vote_id || ' ' || started from public.start_watchlist_vote(
          '${list.id}', '{${list.places[1]}}', '{${list.movies[0]}}');
        rollback;`);
      expect(started.split('\n').at(-1)).toBe(`${list.vote} false`);
      expect((await ok(read(list.people[0], list)))!.id).toBe(list.vote);
    }, 60_000);

    it('refuses, without the ZIP code, when the movies are taken off the list meanwhile', () => {
      const { stderr } = spawnSync('psql', PSQL_ARGS, { encoding: 'utf8',
        input: `select public.watchlist_vote_showings_for_items(array['${randomUUID()}']::uuid[], '{}');` });
      expect(stderr).toContain('Every movie needs a showing');
    });

    it('keeps a ZIP code only with a theater vote', () => {
      for (const values of ["'home', '72712', null, null", "'theater', null, current_date, '{}'", "'other', null, null, null"]) {
        const { status, stderr } = spawnSync('psql', PSQL_ARGS, { encoding: 'utf8', input: `begin;
          insert into public.watchlists (id, kind, name, owner_user_id)
            select '${randomUUID()}', 'shared', 'MOV-775', '${users[0]}';
          insert into public.watchlist_votes (watchlist_id, item_ids, place, zip, day, showings)
            select id, '{}', ${values} from public.watchlists where owner_user_id = '${users[0]}' and kind = 'shared' limit 1;
          rollback;` });
        expect(status).not.toBe(0);
        expect(stderr).toContain('watchlist_votes_place_check');
      }
    });
  });
});

describe('theater lookups in a day — real database', () => {
  const claim = (target_user_id: string, daily_limit: number, client = admin) =>
    client.rpc('claim_vote_theater_lookup', { daily_limit, target_user_id });

  it('refuses the one over the limit, also for requests at the same moment, and starts again the next day', async () => {
    const { client, id } = await makeUser();
    expect(await ok(claim(id, 0))).toBe(false);
    const claims = await Promise.all(Array.from({ length: 12 }, () => ok(claim(id, 5))));
    expect(claims.filter(Boolean)).toHaveLength(5);
    expect(await ok(claim(id, 5))).toBe(false);

    await ok(admin.from('vote_theater_lookups').update({ looked_up_on: dayFromNow(-1) }).eq('user_id', id));
    expect(await ok(claim(id, 5))).toBe(true);
    expect(await ok(admin.from('vote_theater_lookups').select('*').eq('user_id', id)))
      .toEqual([{ looked_up_on: dayFromNow(0), lookups: 1, user_id: id }]);

    expect(await refusal(claim(id, 5, client))).toBe(DENIED);
    expect(await refusal(client.from('vote_theater_lookups').select('*'))).toBe(DENIED);
    await admin.auth.admin.deleteUser(id);
    expect(await ok(admin.from('vote_theater_lookups').select('*').eq('user_id', id))).toEqual([]);
    expect(await refusal(claim(id, 5))).toBe('23503');
  }, 60_000);
});
