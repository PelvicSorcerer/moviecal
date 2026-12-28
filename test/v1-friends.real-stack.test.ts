/**
 * MOV-637 and MOV-658: three people create, join, share and leave a circle, and
 * choose which lists count, through the v1 routes, against a real database.
 *
 * Lane: real-stack (npm run lane:real-stack)
 */
import { randomInt, randomUUID } from 'node:crypto';

import { createClient } from '@supabase/supabase-js';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import * as circlesRoute from '../src/app/api/v1/friends/circles/route';
import * as namedCircleRoute from '../src/app/api/v1/friends/circles/[circleId]/route';
import * as namedInviteRoute from '../src/app/api/v1/friends/circles/[circleId]/invite/route';
import * as namedListsRoute from '../src/app/api/v1/friends/circles/[circleId]/lists/route';
import * as namedListRoute from '../src/app/api/v1/friends/circles/[circleId]/lists/[watchlistId]/route';
import * as namedMeRoute from '../src/app/api/v1/friends/circles/[circleId]/me/route';
import * as namedMemberRoute from '../src/app/api/v1/friends/circles/[circleId]/members/[memberId]/route';
import * as joinAnotherRoute from '../src/app/api/v1/friends/circles/join/route';
import * as circleRoute from '../src/app/api/v1/friends/route';
import * as inviteRoute from '../src/app/api/v1/friends/invite/route';
import * as joinRoute from '../src/app/api/v1/friends/join/route';
import * as listsRoute from '../src/app/api/v1/friends/lists/route';
import * as listRoute from '../src/app/api/v1/friends/lists/[watchlistId]/route';
import * as meRoute from '../src/app/api/v1/friends/me/route';
import * as memberRoute from '../src/app/api/v1/friends/members/[memberId]/route';
import * as moviesRoute from '../src/app/api/v1/friends/movies/route';
import * as moviesByCircleRoute from '../src/app/api/v1/friends/movies-by-circle/route';
import * as previewRoute from '../src/app/api/v1/friends/preview/route';
import * as movieRoute from '../src/app/api/v1/movies/[tmdbId]/route';
import type { Database } from '../src/lib/supabase/database';
import { createSupabaseFriendsRepository } from '../src/lib/supabase/friends';
import { hashWatchlistInviteToken } from '../src/lib/watchlist';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
if (!/^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):54321\/?$/.test(url)) {
  throw new Error('MOV-637 real-stack tests require local Supabase.');
}

const options = { auth: { autoRefreshToken: false, persistSession: false } };
const admin = createClient<Database>(url, process.env.SUPABASE_SERVICE_ROLE_KEY!, options);
type Person = { email: string; id: string; token: string };
type Handler = (request: Request) => Promise<Response>;

const people: Person[] = [];
const movies: Array<{ id: number; tmdbId: number }> = [];
let answers = '';

async function call(person: Person, handler: Handler, body?: unknown) {
  const response = await handler(new Request('https://moviecal.test/api/v1/friends', {
    body: JSON.stringify(body), headers: { authorization: `Bearer ${person.token}` }, method: 'POST',
  }));
  const text = await response.text();
  answers += text;

  return { body: text ? JSON.parse(text) : null, status: response.status };
}

const show = async (person: Person) => (await call(person, circleRoute.GET)).body.circle;
const newToken = async (person: Person) =>
  new URL((await call(person, inviteRoute.POST)).body.inviteUrl).pathname.split('/').pop()!;
const join = (person: Person, token: string, memberName: string) =>
  call(person, joinRoute.POST, { memberName, token });
const remove = (person: Person, memberId: string) => call(person, (request) =>
  memberRoute.DELETE(request, { params: Promise.resolve({ memberId }) }));
const shared = async (person: Person) => Object.fromEntries(
  (await call(person, moviesRoute.GET)).body.movies.map((entry: {
    memberIds: string[]; movie: { tmdbId: number };
  }) => [entry.movie.tmdbId, entry.memberIds]),
);
const friendsOn = async (person: Person, tmdbId: number) => (await call(person, (request) =>
  movieRoute.GET(request, { params: Promise.resolve({ tmdbId: String(tmdbId) }) }))).body.friends;

const listsOf = async (person: Person) => (await call(person, listsRoute.GET)).body.lists;
const setCounts = (person: Person, watchlistId: string, counts: boolean) => call(person, (request) =>
  listRoute.PUT(request, { params: Promise.resolve({ watchlistId }) }), { counts });

async function want(person: Person, ...wanted: typeof movies) {
  const list = await admin.rpc('ensure_personal_watchlist_for_user', { target_user_id: person.id });
  expect((await admin.from('watchlist_items').insert(
    wanted.map(({ id }) => ({ movie_id: id, watchlist_id: list.data! })),
  )).error).toBeNull();
}

describe('v1 friends routes — real database', () => {
  beforeAll(async () => {
    vi.stubEnv('TMDB_API_KEY', 'tmdb-key-for-tests');
    for (let index = 0; index < 3; index += 1) {
      const runId = randomUUID();
      const credentials = { email: `rs-mov637-${runId}@moviecal.test`, password: `Moviecal-${runId}-Aa1!` };
      const created = await admin.auth.admin.createUser({ ...credentials, email_confirm: true });
      expect(created.error).toBeNull();
      const person = { email: credentials.email, id: created.data.user!.id, token: '' };
      people.push(person);
      const signedIn = await createClient(url, anonKey, options).auth.signInWithPassword(credentials);
      expect(signedIn.error).toBeNull();
      person.token = signedIn.data.session!.access_token;

      const tmdbId = 1_500_000_000 + randomInt(100_000_000);
      const movie = await admin.from('movies').insert({
        release_date: '2027-05-14', title: 'MOV-637', tmdb_id: tmdbId,
      }).select('id').single();
      expect(movie.error).toBeNull();
      movies.push({ id: movie.data!.id, tmdbId });
    }

    // TMDb is the one thing here that isn't real.
    const realFetch = globalThis.fetch;
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      const target = new URL(input instanceof Request ? input.url : input);

      return target.host === 'api.themoviedb.org'
        ? Response.json({ id: Number(target.pathname.split('/').pop()), title: 'MOV-637' })
        : realFetch(input, init);
    });
  }, 60_000);

  afterEach(() => {
    for (const { email, id } of people) {
      expect(answers).not.toContain(id);
      expect(answers).not.toContain(email);
    }
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    for (const { id } of people) await admin.auth.admin.deleteUser(id);
    await admin.from('movies').delete().in('id', movies.map(({ id }) => id));
  }, 60_000);

  it('creates, joins, shares, renames, removes and leaves', async () => {
    const [ana, ben, cat] = people;
    const [all, two, onlyBen] = movies;
    await want(ana, all, two);
    await want(ben, all, two, onlyBen);
    await want(cat, all);

    expect(await show(ana)).toBeNull();
    expect(await friendsOn(ana, all.tmdbId)).toBeUndefined();
    expect((await call(ana, circleRoute.POST, { memberName: 'Ana', name: 'Film club' })).status).toBe(201);
    expect((await call(ana, circleRoute.POST, { memberName: 'Ana', name: 'Second' })))
      .toMatchObject({ body: { code: 'already_in_circle' }, status: 409 });

    const token = await newToken(ana);
    expect((await call(ben, previewRoute.POST, { token })).body)
      .toEqual({ alreadyJoined: false, circle: { memberNames: ['Ana'], name: 'Film club' } });
    expect((await join(ben, token, 'Ben')).body.joined).toBe(true);
    expect((await join(ben, token, 'Ben')).body.joined).toBe(false);
    expect((await join(cat, token, 'Cat')).status).toBe(200);

    const circle = await show(ben);
    expect(circle).toMatchObject({
      isInCharge: false,
      members: [
        { isYou: false, name: 'Ana' }, { isYou: true, name: 'Ben' }, { isYou: false, name: 'Cat' },
      ],
      name: 'Film club',
    });
    const [anaId, benId, catId] = circle.members.map(({ id }: { id: string }) => id);

    expect(await shared(ana)).toEqual({ [all.tmdbId]: [benId, catId], [two.tmdbId]: [benId] });
    expect(await shared(ben)).toEqual({ [all.tmdbId]: [anaId, catId], [two.tmdbId]: [anaId] });
    expect(await friendsOn(ana, all.tmdbId))
      .toEqual([{ id: benId, name: 'Ben' }, { id: catId, name: 'Cat' }]);
    expect(await friendsOn(ana, onlyBen.tmdbId)).toEqual([]);

    // A new watched mark counts on the next request, and is not mentioned.
    expect((await admin.from('watched_movies').insert({ movie_id: all.id, user_id: cat.id })).error).toBeNull();
    expect(await shared(ana)).toEqual({ [all.tmdbId]: [benId], [two.tmdbId]: [benId] });

    expect((await call(ben, circleRoute.PATCH, { name: 'Mine' })).status).toBe(403);
    expect((await call(ben, inviteRoute.POST)).status).toBe(403);
    expect((await remove(ben, catId)).status).toBe(403);
    expect((await call(ana, circleRoute.PATCH, { name: 'Matinee' })).body.circle.name).toBe('Matinee');
    expect((await call(ben, meRoute.PATCH, { name: 'Benny' })).body.circle.members[1].name).toBe('Benny');

    const removed = await remove(ana, catId);
    expect(removed.status).toBe(200);
    expect(await show(cat)).toBeNull();
    expect(await join(cat, token, 'Cat')).toMatchObject({ body: { code: 'invite_unavailable' }, status: 404 });
    const fresh = new URL(removed.body.invite.inviteUrl).pathname.split('/').pop()!;
    expect((await call(cat, previewRoute.POST, { token: fresh })).status).toBe(200);
    expect((await call(ana, inviteRoute.DELETE)).status).toBe(204);
    expect((await call(cat, previewRoute.POST, { token: fresh })).status).toBe(404);

    expect((await call(ana, meRoute.DELETE)).status).toBe(204);
    expect((await call(ana, meRoute.DELETE)).status).toBe(204);
    expect(await show(ben)).toMatchObject({ isInCharge: true, members: [{ name: 'Benny' }] });
    expect(await shared(ben)).toEqual({});
    expect((await call(ben, meRoute.DELETE)).status).toBe(204);
  }, 60_000);

  it('counts a shared list only for whoever turns it on', async () => {
    const [ana, ben, cat] = people;
    const tmdbId = 1_600_000_000 + randomInt(100_000_000);
    const movie = await admin.from('movies').insert({ title: 'MOV-658', tmdb_id: tmdbId })
      .select('id').single();
    expect(movie.error).toBeNull();
    movies.push({ id: movie.data!.id, tmdbId });
    const list = await admin.from('watchlists')
      .insert({ kind: 'shared', name: 'MOV-658 night', owner_user_id: ana.id }).select('id').single();
    expect(list.error).toBeNull();
    const id = list.data!.id;
    expect((await admin.from('watchlist_items')
      .insert({ movie_id: movie.data!.id, watchlist_id: id })).error).toBeNull();
    const personal = await admin.rpc('ensure_personal_watchlist_for_user', { target_user_id: ana.id });

    expect((await call(ana, listsRoute.GET)).status).toBe(403);
    expect((await setCounts(ana, id, true)).status).toBe(403);
    await call(ana, circleRoute.POST, { memberName: 'Ana', name: 'Film club' });
    const token = await newToken(ana);
    await join(ben, token, 'Ben');
    await join(cat, token, 'Cat');
    const [anaId, benId] = (await show(ana)).members.map((member: { id: string }) => member.id);

    // Ben is invited but hasn't joined the list, and Cat isn't on it at all.
    expect((await admin.from('watchlist_memberships')
      .insert({ role: 'editor', user_id: ben.id, watchlist_id: id })).error).toBeNull();
    for (const person of [ben, cat]) {
      expect(await listsOf(person)).toEqual([]);
      expect(await setCounts(person, id, true))
        .toMatchObject({ body: { code: 'list_not_found' }, status: 404 });
    }
    expect((await setCounts(ana, personal.data!, true)).status).toBe(404);
    expect((await setCounts(ana, randomUUID(), true)).status).toBe(404);

    expect((await admin.from('watchlist_memberships').update({ accepted_at: new Date().toISOString() })
      .eq('watchlist_id', id).eq('user_id', ben.id)).error).toBeNull();
    expect(await listsOf(ana)).toEqual([{ counts: false, id, name: 'MOV-658 night' }]);

    for (const attempt of [id.toUpperCase(), id]) {
      expect((await setCounts(ana, attempt, true)).status).toBe(204);
    }
    expect(await listsOf(ana)).toEqual([{ counts: true, id, name: 'MOV-658 night' }]);
    expect(await listsOf(ben)).toEqual([{ counts: false, id, name: 'MOV-658 night' }]);
    expect((await shared(ana))[tmdbId]).toBeUndefined();

    expect((await setCounts(ben, id, true)).status).toBe(204);
    const entry = (await call(ana, moviesRoute.GET)).body.movies
      .find((each: { movie: { tmdbId: number } }) => each.movie.tmdbId === tmdbId);
    expect(entry).toMatchObject({ alreadyKnown: true, memberIds: [benId] });
    expect(await friendsOn(ana, tmdbId)).toEqual([{ id: benId, name: 'Ben' }]);
    expect(await friendsOn(ben, tmdbId)).toEqual([{ id: anaId, name: 'Ana' }]);

    // Cat wants it on their own list, so it is news again.
    await want(cat, { id: movie.data!.id, tmdbId });
    expect((await call(ana, moviesRoute.GET)).body.movies
      .find((each: { movie: { tmdbId: number } }) => each.movie.tmdbId === tmdbId).alreadyKnown).toBe(false);

    expect((await setCounts(ana, id, false)).status).toBe(204);
    expect((await shared(ana))[tmdbId]).toBeUndefined();
    expect(await friendsOn(ana, tmdbId)).toEqual([]);
    expect((await listsOf(ana))[0].counts).toBe(false);
  }, 60_000);

  it('acts on the first of two circles, and leaves the other as it was (MOV-692)', async () => {
    const [ana, ben] = people.map((person) => ({
      ...person,
      friends: createSupabaseFriendsRepository({
        adminClient: admin,
        userClient: createClient<Database>(url, anonKey, {
          ...options, global: { headers: { Authorization: `Bearer ${person.token}` } },
        }),
      }),
    }));
    // The tests before this one may leave people in a circle.
    for (const person of people) await call(person, meRoute.DELETE);
    const secondToken = 's'.repeat(32);
    await call(ana, circleRoute.POST, { memberName: 'Ana', name: 'Film club' });
    await join(ben, await newToken(ana), 'Ben');
    const second = await ana.friends.createAnotherCircle('Family', 'Mum');
    await ana.friends.rotateInviteLink(second, hashWatchlistInviteToken(secondToken));
    expect(await ben.friends.joinAnotherCircle(hashWatchlistInviteToken(secondToken), 'Benjamin'))
      .toEqual({ circleId: second, joined: true });

    expect((await call(ben, meRoute.PATCH, { name: 'Benny' })).status).toBe(200);
    expect((await call(ben, previewRoute.POST, { token: secondToken })).body.alreadyJoined).toBe(true);
    expect((await join(ben, secondToken, 'Ben')).body.code).toBe('already_in_circle');
    expect((await ben.friends.listOwnCircles(ben.id))
      .map(({ members, name }) => [name, members.map((member) => member.name)]))
      .toEqual([['Film club', ['Ana', 'Benny']], ['Family', ['Mum', 'Benjamin']]]);

    expect((await remove(ana, (await show(ben)).members[1].id)).status).toBe(200);
    expect(await show(ben)).toMatchObject({ id: second, members: [{ name: 'Mum' }, { name: 'Benjamin' }] });
    expect((await call(ana, meRoute.DELETE)).status).toBe(204);
    expect(await show(ana)).toMatchObject({ id: second, isInCharge: true });
  }, 60_000);

  it('keeps two circles of one person apart', async () => {
    const [ana, ben, cat] = people;
    const at = (
      handler: (request: Request, context: { params: Promise<{ circleId: string }> }) => Promise<Response>,
      circleId: string,
    ): Handler => (request) =>
      handler(request, { params: Promise.resolve({ circleId: circleId.toUpperCase() }) });
    const list = async (person: Person) => (await call(person, circlesRoute.GET)).body.circles
      .map(({ isInCharge, members, name }: {
        isInCharge: boolean; members: Array<{ name: string }>; name: string;
      }) => [name, isInCharge, members.map((member) => member.name)]);
    const start = async (person: Person, name: string, memberName: string) => {
      const answer = await call(person, circlesRoute.POST, { memberName, name });
      expect(answer.status).toBe(201);

      return answer.body.circle.id as string;
    };
    const link = async (person: Person, circleId: string) =>
      new URL((await call(person, at(namedInviteRoute.POST, circleId))).body.inviteUrl)
        .pathname.split('/').pop()!;
    // The tests before this one may leave people in a circle.
    for (const person of people) await call(person, meRoute.DELETE);

    const club = await start(ana, 'Film club', 'Ana');
    const family = await start(ana, 'Family', 'Mum');
    const [clubToken, familyToken] = [await link(ana, club), await link(ana, family)];
    expect((await call(ben, joinAnotherRoute.POST, { memberName: 'Ben', token: clubToken })).body)
      .toMatchObject({ circle: { id: club }, joined: true });
    expect((await call(ben, joinAnotherRoute.POST, { memberName: 'Benjamin', token: familyToken })).body)
      .toMatchObject({ circle: { id: family }, joined: true });
    expect(await join(ben, familyToken, 'Ben'))
      .toMatchObject({ body: { code: 'already_in_circle' }, status: 409 });
    expect((await call(ben, previewRoute.POST, { token: familyToken })).body.alreadyJoined).toBe(true);
    expect(await show(ben)).toMatchObject({ id: club, name: 'Film club' });

    expect((await call(ben, at(namedMeRoute.PATCH, family), { name: 'Benji' })).status).toBe(200);
    expect((await call(ben, meRoute.PATCH, { name: 'Benny' })).status).toBe(200);
    expect((await call(ana, at(namedCircleRoute.PATCH, family), { name: 'Cousins' })).status).toBe(200);
    expect(await list(ben))
      .toEqual([['Film club', false, ['Ana', 'Benny']], ['Cousins', false, ['Mum', 'Benji']]]);

    // Someone in neither, and an id that doesn't exist.
    for (const circleId of [family, randomUUID()]) {
      expect((await call(cat, at(namedMeRoute.PATCH, circleId), { name: 'Cat' })).status).toBe(403);
      expect((await call(cat, at(namedInviteRoute.POST, circleId))).status).toBe(403);
      expect((await call(cat, at(namedMeRoute.DELETE, circleId))).status).toBe(204);
    }

    const benji = (await call(ana, circlesRoute.GET)).body.circles[1].members[1].id;
    const removed = await call(ana, (request) => namedMemberRoute.DELETE(request, {
      params: Promise.resolve({ circleId: family, memberId: benji }),
    }));
    expect(removed.body.invite.inviteUrl).toContain('/friends/join/');
    expect((await call(cat, previewRoute.POST, { token: familyToken })).status).toBe(404);
    expect((await call(cat, previewRoute.POST, { token: clubToken })).status).toBe(200);
    expect(await list(ben)).toEqual([['Film club', false, ['Ana', 'Benny']]]);

    for (let time = 0; time < 2; time += 1) {
      expect((await call(ana, at(namedMeRoute.DELETE, club))).status).toBe(204);
      expect(await list(ana)).toEqual([['Cousins', true, ['Mum']]]);
    }
    expect(await list(ben)).toEqual([['Film club', true, ['Benny']]]);
  }, 60_000);

  it('counts lists and matches movies inside each of two circles (MOV-704)', async () => {
    const [ana, ben] = people;
    const inCircle = (person: Person, circleId: string, handler: typeof namedListsRoute.GET, body?: unknown) =>
      call(person, (request) => handler(request, { params: Promise.resolve({ circleId }) }), body);
    const count = (person: Person, circleId: string, watchlistId: string, counts: boolean) =>
      call(person, (request) => namedListRoute.PUT(request, {
        params: Promise.resolve({ circleId, watchlistId }),
      }), { counts });
    // The tests before this one may leave people in up to two circles.
    for (const person of people) for (let time = 0; time < 2; time += 1) await call(person, meRoute.DELETE);

    const ids: string[] = [];
    for (const [name, anaName, benName] of [['Film club', 'Ana', 'Ben'], ['Family', 'Mum', 'Benjamin']]) {
      const { circle } = (await call(ana, circlesRoute.POST, { memberName: anaName, name })).body;
      const { inviteUrl } = (await inCircle(ana, circle.id, namedInviteRoute.POST)).body;
      const token = new URL(inviteUrl).pathname.split('/').pop();
      expect((await call(ben, joinAnotherRoute.POST, { memberName: benName, token })).status).toBe(200);
      ids.push(circle.id);
    }
    const [club, family] = ids;
    const [benInClub, benInFamily] = (await call(ana, circlesRoute.GET)).body.circles
      .map(({ members }: { members: Array<{ id: string }> }) => members[1].id);

    const tmdbId = 1_700_000_000 + randomInt(100_000_000);
    const movie = await admin.from('movies').insert({ title: 'MOV-704', tmdb_id: tmdbId }).select('id').single();
    movies.push({ id: movie.data!.id, tmdbId });
    const list = (await admin.from('watchlists')
      .insert({ kind: 'shared', name: 'MOV-704 night', owner_user_id: ana.id }).select('id').single()).data!.id;
    expect((await admin.from('watchlist_items')
      .insert({ movie_id: movie.data!.id, watchlist_id: list })).error).toBeNull();
    expect((await admin.from('watchlist_memberships').insert({
      accepted_at: new Date().toISOString(), role: 'editor', user_id: ben.id, watchlist_id: list,
    })).error).toBeNull();
    const circlesOf = async () => (await call(ana, moviesByCircleRoute.GET)).body.movies
      .find((each: { movie: { tmdbId: number } }) => each.movie.tmdbId === tmdbId)?.circles;
    const details = async () => (await call(ana, (request) =>
      movieRoute.GET(request, { params: Promise.resolve({ tmdbId: String(tmdbId) }) }))).body;

    expect((await count(ana, family, list, true)).status).toBe(204);
    expect((await count(ben, club, list, true)).status).toBe(204);
    expect(await circlesOf()).toBeUndefined();
    expect((await count(ben, family, list, true)).status).toBe(204);
    const inFamily = { alreadyKnown: true, circleId: family, memberIds: [benInFamily] };
    expect(await circlesOf()).toEqual([inFamily]);
    expect((await shared(ana))[tmdbId]).toBeUndefined();
    expect(await details()).toMatchObject({
      friendCircles: [{ friends: [{ id: benInFamily, name: 'Benjamin' }], id: family, name: 'Family' }],
      friends: [],
    });
    const countsIn = async (circleId: string) => (await inCircle(ana, circleId, namedListsRoute.GET)).body.lists
      .find(({ id }: { id: string }) => id === list).counts;
    expect([await countsIn(club), await countsIn(family)]).toEqual([false, true]);

    // The older route turns it on in the first circle.
    expect((await setCounts(ana, list, true)).status).toBe(204);
    expect(await circlesOf())
      .toEqual([{ alreadyKnown: true, circleId: club, memberIds: [benInClub] }, inFamily]);
    expect((await shared(ana))[tmdbId]).toEqual([benInClub]);
    expect((await details()).friendCircles).toHaveLength(2);
    expect((await count(ana, family, list, false)).status).toBe(204);
    expect(await circlesOf()).toHaveLength(1);
    expect((await count(people[2], family, list, true)).status).toBe(403);
  }, 60_000);
});
