/**
 * MOV-715: two people on a shared list choose names, get movies to vote on and pick one
 * through the v1 routes, against a real database. MOV-745: they vote.
 * MOV-719: each step reaches the phones it should. Apple is stubbed.
 * MOV-720: the movies come in the orders people made for the list.
 * MOV-778: a vote for a theater, whose movies run out. The showtimes services are stubbed.
 *
 * Lane: real-stack (npm run lane:real-stack)
 */
import { randomInt, randomUUID } from 'node:crypto';

import { createClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, expect, it } from 'vitest';

const push = vi.hoisted(() => ({ after: vi.fn(), sendPushes: vi.fn() }));
vi.mock('next/server', async (load) => ({ ...await load<object>(), after: push.after }));
vi.mock('../src/lib/notifications/apple-push', () => ({
  getProviderToken: () => 'provider-token', sendPushes: push.sendPushes,
}));

const findStillPlaying = vi.hoisted(() => vi.fn());
vi.mock('../src/lib/showtimes/tonight', () => ({ findStillPlaying }));

import * as onePhone from '../src/app/api/v1/watchlists/[watchlistId]/one-phone-vote/route';
import * as me from '../src/app/api/v1/watchlists/[watchlistId]/people/me/route';
import * as people from '../src/app/api/v1/watchlists/[watchlistId]/people/route';
import * as pick from '../src/app/api/v1/watchlists/[watchlistId]/pick/route';
import * as answers from '../src/app/api/v1/watchlists/[watchlistId]/vote/[voteId]/answers/route';
import * as finish from '../src/app/api/v1/watchlists/[watchlistId]/vote/[voteId]/finish/route';
import * as more from '../src/app/api/v1/watchlists/[watchlistId]/vote/[voteId]/more/route';
import * as end from '../src/app/api/v1/watchlists/[watchlistId]/vote/[voteId]/route';
import * as vote from '../src/app/api/v1/watchlists/[watchlistId]/vote/route';
import type { Database } from '../src/lib/supabase/database';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
if (!/^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):54321\/?$/.test(url)) {
  throw new Error('MOV-715 real-stack tests require local Supabase.');
}

const options = { auth: { autoRefreshToken: false, persistSession: false } };
const admin = createClient<Database>(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, options);
const firstTmdbId = randomInt(1_500_000_000, 2_000_000_000);
/** Eleven movies, the first the longest on the list. The last isn't out yet. */
const tmdbIds = Array.from({ length: 11 }, (_, index) => firstTmdbId + index);
const accounts: Array<{ email: string; id: string; token: string }> = [];
let listId = '';

type Person = typeof accounts[number];
type Handler = (request: Request, context: {
  params: Promise<{ voteId: string; watchlistId: string }>;
}) => Promise<Response>;

async function call(person: Person, handler: Handler, body?: unknown, voteId = '') {
  const response = await handler(new Request('https://moviecal.test/api/v1/watchlists', {
    body: JSON.stringify(body), headers: { authorization: `Bearer ${person.token}` }, method: 'POST',
  }), { params: Promise.resolve({ voteId, watchlistId: listId }) });
  const text = await response.text();
  for (const { email, id } of accounts) {
    expect(text).not.toContain(id);
    expect(text).not.toContain(email);
  }

  return { body: text ? JSON.parse(text) : null, status: response.status };
}

/** Lets the server send what it has to, and returns which phones got what. */
async function pushesSent(): Promise<string[]> {
  const sent: string[] = [];
  push.sendPushes.mockImplementation(async (pushes) => pushes.map(
    ({ deviceToken, payload }: { deviceToken: string; payload: { kind: string; watchlistId: string } }) => {
      expect(payload.watchlistId).toBe(listId);
      sent.push(`${payload.kind} ${deviceToken}`);
      return { status: 200 };
    },
  ));
  for (const [send] of push.after.mock.calls.splice(0)) await send();

  return sent.sort();
}

const offered = (movies: Array<{ movie: { tmdbId: number } }>) =>
  movies.map(({ movie }) => movie.tmdbId - firstTmdbId);
const sameAnswer = (indexes: number[], answer: string) =>
  ({ answers: Object.fromEntries(indexes.map((index) => [tmdbIds[index], answer])) });

beforeAll(async () => {
  for (let index = 0; index < 3; index += 1) {
    const runId = randomUUID();
    const credentials = { email: `rs-mov715-${runId}@moviecal.test`, password: `Moviecal-${runId}-Aa1!` };
    const created = await admin.auth.admin.createUser({ ...credentials, email_confirm: true });
    expect(created.error).toBeNull();
    const signedIn = await createClient(url, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, options)
      .auth.signInWithPassword(credentials);
    expect(signedIn.error).toBeNull();
    accounts.push({
      email: credentials.email, id: created.data.user!.id, token: signedIn.data.session!.access_token,
    });
  }

  const [ana, ben] = accounts;
  const list = await admin.from('watchlists')
    .insert({ kind: 'shared', name: 'MOV-715', owner_user_id: ana.id }).select('id').single();
  expect(list.error).toBeNull();
  listId = list.data!.id;
  expect((await admin.from('watchlist_memberships').insert({
    accepted_at: new Date().toISOString(), role: 'editor', user_id: ben.id, watchlist_id: listId,
  })).error).toBeNull();
  const movies = await admin.from('movies').insert(tmdbIds.map((tmdb_id, index) => ({
    raw_json: { genres: [{ id: 18, name: 'Drama' }], runtime: 100 },
    release_date: index === 10 ? '2999-01-01' : '2020-05-14',
    title: `MOV-715 ${index}`,
    tmdb_id,
  }))).select('id, tmdb_id');
  expect(movies.error).toBeNull();
  expect((await admin.from('watchlist_items').insert(movies.data!.map(({ id, tmdb_id }) => ({
    added_at: new Date(Date.UTC(2026, 0, 1 + tmdb_id - firstTmdbId)).toISOString(),
    movie_id: id,
    watchlist_id: listId,
  })))).error).toBeNull();
  // Ben has watched the second movie, which only Ben can see.
  expect((await admin.from('watched_movies').insert({
    movie_id: movies.data!.find(({ tmdb_id }) => tmdb_id === tmdbIds[1])!.id, user_id: ben.id,
  })).error).toBeNull();
}, 60_000);

afterAll(async () => {
  for (const { id } of accounts) await admin.auth.admin.deleteUser(id);
  await admin.from('movies').delete().in('tmdb_id', tmdbIds);
}, 60_000);

it('chooses names and movies, and picks one', async () => {
  const [ana, ben, eve] = accounts;
  for (const handler of [people.GET, pick.GET]) {
    expect(await call(eve, handler)).toEqual({
      body: { code: 'list_not_found', error: 'Watchlist not found.' }, status: 404,
    });
  }
  const { body: { people: members } } = await call(ana, people.GET);
  const memberIds = [members.find(({ isYou }: { isYou: boolean }) => !isYou).id];
  expect((await call(ana, me.PUT, { name: ' Ana ' })).body.people[0]).toMatchObject({ isYou: true, name: 'Ana' });
  expect((await call(ben, me.PUT, { name: 'Ben' })).status).toBe(200);

  const first = await call(ana, onePhone.POST, { memberIds });
  expect(offered(first.body.movies)).toEqual([0, 2, 3, 4, 5, 6, 7, 8]);
  expect(first.body.movies[0]).toMatchObject({ genres: ['Drama'], runtimeMinutes: 100 });
  // One more is left: Ben has watched the second, and the last isn't out yet.
  const shown = [0, 2, 3, 4, 5, 6, 7, 8].map((index) => tmdbIds[index]);
  expect(offered((await call(ana, onePhone.POST, { memberIds, offered: shown })).body.movies)).toEqual([9]);

  expect((await call(ana, pick.GET)).body).toEqual({ pick: null });
  const picked = await call(ben, pick.PUT, { tmdbId: tmdbIds[9] });
  expect(picked.body.pick).toMatchObject({ movie: { tmdbId: tmdbIds[9] }, pickedBy: memberIds[0] });
  expect(await call(ana, pick.GET)).toEqual(picked);
}, 60_000);

it('runs a whole vote by two people', async () => {
  const [ana, ben, eve] = accounts;
  expect((await call(eve, vote.GET)).body.code).toBe('list_not_found');
  const { body: { people: members } } = await call(ana, people.GET);
  const memberIds = [members.find(({ isYou }: { isYou: boolean }) => !isYou).id];
  const started = await call(ana, vote.POST, { memberIds });
  expect(started.status).toBe(201);
  expect(offered(started.body.vote.movies)).toEqual([0, 2, 3, 4, 5, 6, 7, 8]);
  expect(started.body.vote.movies[0]).toMatchObject({ genres: ['Drama'], runtimeMinutes: 100, yourAnswer: null });
  const voteId = started.body.vote.id;
  // Hexadecimal, and no other test's.
  const [anaPhone, benPhone] = [ana, ben].map(({ id }) => id.replaceAll('-', ''));
  expect((await admin.from('push_devices').insert([
    { token: anaPhone, user_id: ana.id }, { token: benPhone, user_id: ben.id },
  ])).error).toBeNull();
  expect(await pushesSent()).toEqual([`vote-started ${benPhone}`]);
  expect(await call(ben, vote.POST, { memberIds: [] })).toMatchObject({
    body: { started: false, vote: { id: voteId } }, status: 200,
  });

  await call(ana, answers.PUT, sameAnswer([0, 2, 3, 4, 5, 6, 7, 8], 'no'), voteId);
  expect((await call(ana, finish.PUT, undefined, voteId)).body.vote.result).toBeNull();
  expect((await call(ben, finish.PUT, undefined, voteId)).body.code).toBe('answers_missing');
  await call(ben, answers.PUT, sameAnswer([0, 2, 3, 4, 5, 6, 7, 8], 'yes'), voteId);
  const nothing = await call(ben, finish.PUT, undefined, voteId);
  expect(nothing.body.vote.result.nothingSuitsEveryone).toBe(true);
  expect(await pushesSent()).toEqual([`vote-finished ${anaPhone}`]);
  expect((await call(ben, answers.PUT, sameAnswer([0], 'no'), voteId)).body.code).toBe('answers_closed');

  // One more is left: the last one isn't out yet.
  const added = await call(ben, more.POST, undefined, voteId);
  expect(added.body).toMatchObject({ added: true, vote: { result: null } });
  expect(offered(added.body.vote.movies)).toEqual([0, 2, 3, 4, 5, 6, 7, 8, 9]);
  expect((await call(ana, more.POST, undefined, voteId)).body.added).toBe(false);
  expect(await pushesSent()).toEqual([`vote-more ${anaPhone}`]);
  for (const person of [ana, ben]) {
    await call(person, answers.PUT, sameAnswer([9], 'fine'), voteId);
    await call(person, finish.PUT, undefined, voteId);
  }
  const { body: { vote: done } } = await call(ana, vote.GET);
  expect(done.result.nothingSuitsEveryone).toBe(false);
  expect(done.result.movies[0]).toEqual({ fine: 2, no: 0, tmdbId: tmdbIds[9], yes: 0 });
  expect(done.result.movies[1]).toEqual({ fine: 0, no: 1, tmdbId: tmdbIds[0], yes: 1 });
  expect((await call(ana, more.POST, undefined, voteId)).body.code).toBe('no_movies');

  // Starting ended the last pick. Ending the vote leaves this one.
  expect((await call(ana, pick.GET)).body).toEqual({ pick: null });
  const picked = await call(ben, pick.PUT, { tmdbId: tmdbIds[9] });
  expect((await call(ben, end.DELETE, undefined, voteId)).status).toBe(204);
  expect((await call(ana, end.DELETE, undefined, voteId)).status).toBe(204);
  expect((await call(ana, vote.GET)).body).toEqual({ vote: null });
  expect(await call(ana, pick.GET)).toEqual(picked);
}, 60_000);

it('goes by the list’s order, and by everyone’s once two people have one', async () => {
  const [ana, ben, eve] = accounts;
  const { body: { people: members } } = await call(ana, people.GET);
  const memberIds = [members.find(({ isYou }: { isYou: boolean }) => !isYou).id];
  const rows = await admin.from('watchlist_items')
    .select('id, movie:movies!watchlist_items_movie_id_fkey (tmdb_id)').eq('watchlist_id', listId);
  const itemIds = (...indexes: number[]) => indexes.map((index) =>
    rows.data!.find(({ movie }) => movie!.tmdb_id === tmdbIds[index])!.id);
  const as = ({ token }: Person) => createClient<Database>(url, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    ...options, global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const arrange = async (person: Person, order: 'list' | 'own', ...indexes: number[]) =>
    expect((await as(person).rpc(
      order === 'list' ? 'place_watchlist_items_last' : 'place_own_watchlist_items_last',
      { target_item_ids: itemIds(...indexes), target_watchlist_id: listId },
    )).error).toBeNull();
  const ask = async () => (await call(ana, onePhone.POST, { memberIds })).body.movies;
  const placesOf = (movies: Array<{ place: { order: string; position: number } | null }>) =>
    movies.map(({ place }) => place && `${place.order} ${place.position}`);

  await arrange(ana, 'list', 9, 8, 1, 7);
  // One place is taken away again, which leaves a gap. Ben has watched 1.
  expect((await as(ana).rpc('unplace_watchlist_item', {
    target_item_id: itemIds(8)[0], target_watchlist_id: listId,
  })).error).toBeNull();
  const byList = await ask();
  expect(offered(byList)).toEqual([9, 7, 0, 2, 3, 4, 5, 6]);
  expect(placesOf(byList)).toEqual(['list 1', 'list 3', ...Array(6).fill(null)]);

  // One person's own order is theirs alone, so it changes nothing.
  await arrange(ben, 'own', 6, 5);
  expect(await ask()).toEqual(byList);

  // 5 is on both, second and first. 6 is only Ben’s and 4 only Ana’s.
  await arrange(ana, 'own', 5, 4);
  const byEveryone = await ask();
  expect(offered(byEveryone)).toEqual([5, 6, 4, 0, 2, 3, 7, 8]);
  expect(placesOf(byEveryone)).toEqual(['everyone 1', 'everyone 2', 'everyone 3', ...Array(5).fill(null)]);

  const { body: { vote: started } } = await call(ben, vote.POST, {
    memberIds: members.filter(({ isYou }: { isYou: boolean }) => isYou).map(({ id }: { id: string }) => id),
  });
  expect(offered(started.movies)).toEqual([5, 6, 4, 0, 2, 3, 7, 8]);
  // Without a second own order the places are the list's again. The movies stay.
  expect((await as(ana).rpc('clear_own_list_order', { target_watchlist_id: listId })).error).toBeNull();
  const { body: { vote: after } } = await call(ana, vote.GET);
  expect(offered(after.movies)).toEqual([5, 6, 4, 0, 2, 3, 7, 8]);
  expect(placesOf(after.movies)).toEqual([...Array(6).fill(null), 'list 3', null]);
  expect((await call(eve, vote.GET)).body.code).toBe('list_not_found');
}, 60_000);

it('runs a whole vote for a theater, whose movies run out', async () => {
  const [ana, ben] = accounts;
  const current = (await call(ana, vote.GET)).body.vote;
  if (current) await call(ana, end.DELETE, undefined, current.id);
  const { body: { people: members } } = await call(ana, people.GET);
  const memberIds = [members.find(({ isYou }: { isYou: boolean }) => !isYou).id];
  const date = new Date().toISOString().slice(0, 10);
  const theater = { date, memberIds, place: 'theater', zip: '72712' };
  /** Seconds until each movie's showings. */
  let playing: Record<number, number[]> = { 0: [3, 3600], 2: [3], 3: [3600], 10: [3600] };
  findStillPlaying.mockImplementation(async (_client, { mayStart, movies }) => {
    if (!await mayStart()) return { lookups: 0, status: 'too-many-lookups' };

    return {
      lookups: 1,
      movies: movies.flatMap(({ tmdbId }: { tmdbId: number }) => {
        const starts = playing[tmdbId - firstTmdbId];

        return starts ? [{ theaters: [{
          city: 'Rogers', distanceMiles: 4.2, id: 'malco', name: '  Towne   Cinema ', source: 'api-cinema',
          showings: starts.map((seconds) => ({
            bookingUrl: 'https://tickets.example/1', format: null, id: String(seconds), soldOut: false,
            startsAt: `${date}T19:30`, startsAtMoment: new Date(Date.now() + seconds * 1000).toISOString(),
          })),
        }], tmdbId }] : [];
      }),
      notChecked: [],
      status: 'found',
    };
  });
  const indexes = (movies: Array<{ movie: { tmdbId: number } }>) => offered(movies).sort((a, b) => a - b);

  // At the same moment for home and for a theater: one vote, whichever it is.
  const [one, other] = await Promise.all([
    call(ana, vote.POST, theater), call(ana, vote.POST, { memberIds }),
  ]);
  expect([one.status, other.status].sort()).toEqual([200, 201]);
  expect(one.body.vote.id).toBe(other.body.vote.id);
  await call(ana, end.DELETE, undefined, one.body.vote.id);

  const started = await call(ana, vote.POST, theater);
  expect(started.status).toBe(201);
  // The last isn't out yet, and already plays.
  expect(indexes(started.body.vote.movies)).toEqual([0, 2, 3, 10]);
  expect(started.body.vote).toMatchObject({
    credits: [{ name: 'API Cinéma' }], date, place: 'theater', ranOut: 0, zip: '72712',
  });
  const voteId = started.body.vote.id;
  const soon = started.body.vote.movies.find(({ movie }: { movie: { tmdbId: number } }) => movie.tmdbId === tmdbIds[0]);
  expect(soon.showings).toHaveLength(2);
  expect(soon.showings[0]).toEqual({
    bookingUrl: 'https://tickets.example/1', city: 'Rogers', distanceMiles: 4.2, format: null, source: 'api-cinema',
    startsAt: `${date}T19:30`, startsAtMoment: expect.stringMatching(/Z$/), theaterName: 'Towne Cinema',
  });

  await new Promise((resolve) => { setTimeout(resolve, 3500); });
  const { body: { vote: later } } = await call(ben, vote.GET);
  expect(indexes(later.movies)).toEqual([0, 3, 10]);
  expect(later.ranOut).toBe(1);
  expect((await call(ben, pick.PUT, { tmdbId: tmdbIds[2] })).body.code).toBe('movie_ran_out');
  for (const person of [ana, ben]) {
    await call(person, answers.PUT, sameAnswer([0, 2, 3, 10], 'yes'), voteId);
    await call(person, finish.PUT, undefined, voteId);
  }
  const { body: { vote: done } } = await call(ana, vote.GET);
  expect(done.result.movies.map(({ tmdbId }: { tmdbId: number }) => tmdbId - firstTmdbId).sort()).toEqual([0, 10, 3]);

  // More near the same place, without the one that ran out.
  playing = { 2: [3600], 4: [2] };
  const added = await call(ben, more.POST, undefined, voteId);
  expect(added.body.added).toBe(true);
  expect(indexes(added.body.vote.movies)).toEqual([0, 3, 4, 10]);
  expect(findStillPlaying.mock.lastCall![1]).toMatchObject({ date, zip: '72712' });
  await call(ana, end.DELETE, undefined, voteId);

  // One in which everything ran out gives way.
  playing = { 4: [2] };
  const short = (await call(ana, vote.POST, theater)).body.vote.id;
  await new Promise((resolve) => { setTimeout(resolve, 2500); });
  expect((await call(ana, vote.GET)).body.vote).toMatchObject({ id: short, movies: [], ranOut: 1 });
  const next = await call(ana, vote.POST, { memberIds });
  expect(next).toMatchObject({ body: { started: true, vote: { place: 'home' } }, status: 201 });
  expect(next.body.vote.id).not.toBe(short);
  await call(ana, end.DELETE, undefined, next.body.vote.id);

  playing = {};
  const codes = [];
  for (let search = 0; search < 4; search += 1) codes.push((await call(ana, vote.POST, theater)).body.code);
  expect(codes[0]).toBe('nothing_playing');
  expect(codes[3]).toBe('too_many_lookups');
  // Ben has their own limit.
  const anaId = members.find(({ isYou }: { isYou: boolean }) => isYou).id;
  expect((await call(ben, vote.POST, { ...theater, memberIds: [anaId] })).body.code).toBe('nothing_playing');
}, 60_000);
