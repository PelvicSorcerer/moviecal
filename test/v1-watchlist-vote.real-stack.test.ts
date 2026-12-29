/**
 * MOV-715: two people on a shared list choose names, get movies to vote on and pick one
 * through the v1 routes, against a real database.
 *
 * Lane: real-stack (npm run lane:real-stack)
 */
import { randomInt, randomUUID } from 'node:crypto';

import { createClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, expect, it } from 'vitest';

import * as onePhone from '../src/app/api/v1/watchlists/[watchlistId]/one-phone-vote/route';
import * as me from '../src/app/api/v1/watchlists/[watchlistId]/people/me/route';
import * as people from '../src/app/api/v1/watchlists/[watchlistId]/people/route';
import * as pick from '../src/app/api/v1/watchlists/[watchlistId]/pick/route';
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
  params: Promise<{ watchlistId: string }>;
}) => Promise<Response>;

async function call(person: Person, handler: Handler, body?: unknown) {
  const response = await handler(new Request('https://moviecal.test/api/v1/watchlists', {
    body: JSON.stringify(body), headers: { authorization: `Bearer ${person.token}` }, method: 'POST',
  }), { params: Promise.resolve({ watchlistId: listId }) });
  const text = await response.text();
  for (const { email, id } of accounts) {
    expect(text).not.toContain(id);
    expect(text).not.toContain(email);
  }

  return { body: text ? JSON.parse(text) : null, status: response.status };
}

const offered = (movies: Array<{ movie: { tmdbId: number } }>) =>
  movies.map(({ movie }) => movie.tmdbId - firstTmdbId);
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
