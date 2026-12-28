/** MOV-703 and MOV-704: the routes that name a circle, and the older ones for someone in two. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createFriendsWorld } from './support/mocks/friends-world';

const mocks = vi.hoisted(() => ({
  createSupabaseFriendsRepository: vi.fn(),
  resolveAuthTokensWithClient: vi.fn(),
}));

vi.mock('../src/lib/auth/identity', () => ({
  resolveAuthTokensWithClient: mocks.resolveAuthTokensWithClient,
}));
vi.mock('../src/lib/supabase/server', () => ({
  createServerSupabaseClient: vi.fn(),
  createServerSupabaseServiceRoleClient: vi.fn(),
}));
vi.mock('../src/lib/supabase/friends', () => ({
  createSupabaseFriendsRepository: mocks.createSupabaseFriendsRepository,
}));

import * as circlesRoute from '../src/app/api/v1/friends/circles/route';
import * as circleRoute from '../src/app/api/v1/friends/circles/[circleId]/route';
import * as inviteRoute from '../src/app/api/v1/friends/circles/[circleId]/invite/route';
import * as meRoute from '../src/app/api/v1/friends/circles/[circleId]/me/route';
import * as listsRoute from '../src/app/api/v1/friends/circles/[circleId]/lists/route';
import * as listRoute from '../src/app/api/v1/friends/circles/[circleId]/lists/[watchlistId]/route';
import * as memberRoute from '../src/app/api/v1/friends/circles/[circleId]/members/[memberId]/route';
import * as joinRoute from '../src/app/api/v1/friends/circles/join/route';
import * as oldInviteRoute from '../src/app/api/v1/friends/invite/route';
import * as oldJoinRoute from '../src/app/api/v1/friends/join/route';
import * as oldListsRoute from '../src/app/api/v1/friends/lists/route';
import * as oldListRoute from '../src/app/api/v1/friends/lists/[watchlistId]/route';
import * as oldMeRoute from '../src/app/api/v1/friends/me/route';
import * as oldMemberRoute from '../src/app/api/v1/friends/members/[memberId]/route';
import * as oldMoviesRoute from '../src/app/api/v1/friends/movies/route';
import * as moviesRoute from '../src/app/api/v1/friends/movies-by-circle/route';
import * as previewRoute from '../src/app/api/v1/friends/preview/route';
import * as oldRoute from '../src/app/api/v1/friends/route';

const ANA = 'account-ana';
const BEN = 'account-ben';
const CAT = 'account-cat';
const NO_CIRCLE = '00000000-0000-4000-8000-000000000000';
/** Movie 3 comes out first, and nobody knows when movie 2 does. */
const MOVIES = [[1, '2027-02-01'], [2, null], [3, '2027-01-01']].map(([id, release_date]) => ({
  id: id as number, raw_json: {}, release_date: release_date as string | null, title: `Movie ${id}`,
  tmdb_id: 100 + (id as number), updated_at: '2026-12-28T00:00:00Z',
}));
const DENIED = {
  body: { code: 'access_denied', error: 'Friends circle access denied.' }, status: 403,
};
const IN_ONE = { body: { code: 'already_in_circle' }, status: 409 };

type Handler = (request: Request) => Promise<Response>;
type NamedHandler<P> = (request: Request, context: { params: Promise<P> }) => Promise<Response>;

let world = createFriendsWorld();
let answers: string[] = [];

/** Gives a handler its circle, in capitals, as the app writes ids. */
const at = (handler: NamedHandler<{ circleId: string }>, circleId: string): Handler => (request) =>
  handler(request, { params: Promise.resolve({ circleId: circleId.toUpperCase() }) });
const memberAt = (circleId: string, memberId: string): Handler => (request) =>
  memberRoute.DELETE(request, {
    params: Promise.resolve({ circleId, memberId: memberId.toUpperCase() }),
  });
const listAt = (circleId: string, watchlistId: string): Handler => (request) =>
  listRoute.PUT(request, {
    params: Promise.resolve({ circleId: circleId.toUpperCase(), watchlistId: watchlistId.toUpperCase() }),
  });

async function call(who: string | null, handler: Handler, body?: unknown) {
  mocks.resolveAuthTokensWithClient.mockResolvedValue({
    refreshedSession: null,
    shouldClearCookies: false,
    user: who ? { email: `${who}@example.com`, id: who } : null,
  });
  mocks.createSupabaseFriendsRepository.mockReturnValue(world.repositoryFor(who ?? ''));
  const response = await handler(new Request('https://moviecal.test/api/v1/friends/circles', {
    body: JSON.stringify(body), headers: { authorization: 'Bearer valid-token' }, method: 'POST',
  }));
  const text = await response.text();
  answers.push(text);

  return { body: text ? JSON.parse(text) : null, status: response.status };
}

const list = async (who: string) => (await call(who, circlesRoute.GET)).body.circles;
/** Each circle's name with its people, `*` for the caller. */
const summary = async (who: string) => (await list(who)).map((circle: {
  members: Array<{ isYou: boolean; name: string }>; name: string;
}) => `${circle.name}: ${circle.members.map(({ isYou, name }) => name + (isYou ? '*' : '')).join(', ')}`);
const start = async (who: string, name: string, memberName: string) =>
  (await call(who, circlesRoute.POST, { memberName, name })).body.circle.id as string;
const tokenOf = ({ inviteUrl }: { inviteUrl: string }) => new URL(inviteUrl).pathname.split('/').pop()!;
const link = async (who: string, circleId: string) =>
  tokenOf((await call(who, at(inviteRoute.POST, circleId))).body);
const join = (who: string, token: string, memberName: string) =>
  call(who, joinRoute.POST, { memberName, token });
const alreadyJoined = async (who: string, token: string) =>
  (await call(who, previewRoute.POST, { token })).body.alreadyJoined;

/** Ana runs both circles and Ben is in both, under other names. Cat is in the second. */
async function twoCircles() {
  const club = await start(ANA, 'Film club', 'Ana');
  const family = await start(ANA, 'Family', 'Mum');
  const [clubToken, familyToken] = [await link(ANA, club), await link(ANA, family)];
  await join(BEN, clubToken, 'Ben');
  await join(BEN, familyToken, 'Benjamin');
  await join(CAT, familyToken, 'Cat');

  return { club, clubToken, family, familyToken };
}

const NAMED: Array<[string, (circleId: string) => Handler, unknown]> = [
  ['PATCH circle', (id) => at(circleRoute.PATCH, id), { name: 'Mine' }],
  ['PATCH me', (id) => at(meRoute.PATCH, id), { name: 'Mine' }],
  ['POST invite', (id) => at(inviteRoute.POST, id), undefined],
  ['DELETE invite', (id) => at(inviteRoute.DELETE, id), undefined],
  ['DELETE member', (id) => memberAt(id, NO_CIRCLE), undefined],
  ['GET lists', (id) => at(listsRoute.GET, id), undefined],
  ['PUT list', (id) => listAt(id, NO_CIRCLE), { counts: true }],
];
const FOR_EVERY_MEMBER = ['PATCH me', 'GET lists', 'PUT list'];

const countedIn = async (who: string, circleId: string) =>
  (await call(who, at(listsRoute.GET, circleId))).body.lists
    .map(({ counts, name }: { counts: boolean; name: string }) => [name, counts]);
/** Each movie with its circles, as `[circleId, memberIds, alreadyKnown]`. */
const moviesOf = async (who: string) => (await call(who, moviesRoute.GET)).body.movies
  .map(({ circles, movie }: {
    circles: Array<{ alreadyKnown: boolean; circleId: string; memberIds: string[] }>;
    movie: { tmdbId: number };
  }) => [movie.tmdbId, ...circles.map((each) => [each.circleId, each.memberIds, each.alreadyKnown])]);

describe('v1 friends circles by id', () => {
  const consoleSpies = (['error', 'warn', 'info', 'log'] as const)
    .map((method) => vi.spyOn(console, method));

  beforeEach(() => {
    vi.clearAllMocks();
    world = createFriendsWorld(MOVIES);
    answers = [];
  });

  afterEach(() => {
    // No answer in this file may name an account, and nothing may be logged.
    expect(answers.join('\n')).not.toMatch(/account-|@example|userId|user_id|email/);
    for (const spy of consoleSpies) expect(spy).not.toHaveBeenCalled();
  });

  it.each([
    ['GET circles', circlesRoute.GET],
    ['POST circles', circlesRoute.POST],
    ['POST join', joinRoute.POST],
    ['GET movies', moviesRoute.GET],
    ['DELETE me', at(meRoute.DELETE, NO_CIRCLE)],
    ...NAMED.map(([name, handler]) => [name, handler(NO_CIRCLE)] as [string, Handler]),
  ])('%s answers 401 before anything is read', async (_name, handler) => {
    expect(await call(null, handler)).toEqual({ body: { error: 'Unauthorized.' }, status: 401 });
    expect(mocks.createSupabaseFriendsRepository).not.toHaveBeenCalled();
  });

  it('starts, joins and lists circles in the order the person joined them', async () => {
    expect(await call(ANA, circlesRoute.GET)).toEqual({ body: { circles: [] }, status: 200 });
    const { club, family, familyToken } = await twoCircles();

    expect(await summary(ANA)).toEqual(['Film club: Ana*, Ben', 'Family: Mum*, Benjamin, Cat']);
    expect((await list(ANA)).map(({ id }: { id: string }) => id)).toEqual([club, family]);
    expect(await summary(CAT)).toEqual(['Family: Mum, Benjamin, Cat*']);
    // Cat's first is Ana's second, and joining it again changes nothing.
    expect(await join(CAT, familyToken, 'Kitty')).toMatchObject({
      body: { circle: { id: family, isInCharge: false }, joined: false }, status: 200,
    });
    const third = await call(CAT, circlesRoute.POST, { memberName: ' Cat ', name: 'Work' });
    expect(third).toMatchObject({
      body: { circle: { isInCharge: true, members: [{ isYou: true, name: 'Cat' }], name: 'Work' } },
      status: 201,
    });
    expect(await summary(CAT)).toEqual(['Family: Mum, Benjamin, Cat*', 'Work: Cat*']);
  });

  it('answers a join with the circle the link was for', async () => {
    const club = await start(ANA, 'Film club', 'Ana');
    await start(BEN, 'Work', 'Ben');

    expect(await join(BEN, await link(ANA, club), 'Benny')).toMatchObject({
      body: { circle: { id: club, name: 'Film club' }, joined: true }, status: 200,
    });
    expect(await join(BEN, 'x'.repeat(32), 'Benny'))
      .toMatchObject({ body: { code: 'invite_unavailable' }, status: 404 });
    expect((await call(BEN, circlesRoute.POST, { memberName: '', name: 'Third' })).status).toBe(400);
  });

  it('refuses an eleventh circle', async () => {
    const token = await link(ANA, await start(ANA, 'Film club', 'Ana'));
    for (let count = 0; count < 10; count += 1) await start(BEN, `Circle ${count}`, 'Ben');

    for (const attempt of [
      await call(BEN, circlesRoute.POST, { memberName: 'Ben', name: 'Eleventh' }),
      await join(BEN, token, 'Ben'),
    ]) {
      expect(attempt).toMatchObject({ body: { code: 'too_many_circles' }, status: 409 });
    }
    expect(await list(BEN)).toHaveLength(10);
  });

  it('renames one circle, and one name in one circle', async () => {
    const { family } = await twoCircles();

    expect((await call(ANA, at(circleRoute.PATCH, family), { name: 'Cousins' })).body.circle)
      .toMatchObject({ id: family, name: 'Cousins' });
    expect((await call(BEN, at(meRoute.PATCH, family), { name: 'Benji' })).body.circle)
      .toMatchObject({ id: family, members: [{ name: 'Mum' }, { name: 'Benji' }, { name: 'Cat' }] });
    expect(await summary(BEN)).toEqual(['Film club: Ana, Ben*', 'Cousins: Mum, Benji*, Cat']);
    expect((await call(BEN, at(meRoute.PATCH, family), { name: ' ' })).status).toBe(400);
  });

  it('replaces and revokes one circle’s link', async () => {
    const { clubToken, family, familyToken } = await twoCircles();
    const fresh = await link(ANA, family);

    expect((await call(CAT, previewRoute.POST, { token: familyToken })).status).toBe(404);
    expect(await alreadyJoined(CAT, fresh)).toBe(true);
    expect((await call(ANA, at(inviteRoute.DELETE, family))).status).toBe(204);
    expect((await call(CAT, previewRoute.POST, { token: fresh })).status).toBe(404);
    expect(await alreadyJoined(CAT, clubToken)).toBe(false);
  });

  it('removes someone from one circle and replaces only its link', async () => {
    const { club, clubToken, family, familyToken } = await twoCircles();
    const [benInClub, benInFamily] = [world.memberIdOf(BEN, club), world.memberIdOf(BEN, family)];

    // Ben's place in one circle is nobody in the other.
    expect(await call(ANA, memberAt(family, benInClub)))
      .toMatchObject({ body: { code: 'member_not_found' }, status: 404 });
    const removed = await call(ANA, memberAt(family, benInFamily));
    expect(removed.status).toBe(200);
    expect(await summary(ANA)).toEqual(['Film club: Ana*, Ben', 'Family: Mum*, Cat']);
    expect((await call(BEN, previewRoute.POST, { token: familyToken })).status).toBe(404);
    expect(await alreadyJoined(BEN, tokenOf(removed.body.invite))).toBe(false);
    expect(await alreadyJoined(BEN, clubToken)).toBe(true);
  });

  it('leaves one circle, also when asked twice, and passes on only that one', async () => {
    const { club, family } = await twoCircles();

    for (let time = 0; time < 2; time += 1) {
      expect(await call(ANA, at(meRoute.DELETE, club))).toEqual({ body: null, status: 204 });
      expect(await summary(ANA)).toEqual(['Family: Mum*, Benjamin, Cat']);
    }
    expect((await list(BEN)).map(({ id, isInCharge }: { id: string; isInCharge: boolean }) =>
      [id, isInCharge])).toEqual([[club, true], [family, false]]);
  });

  it('gives an unknown circle and someone else’s one answer, and changes nothing', async () => {
    const { club } = await twoCircles();
    const before = await summary(ANA);

    for (const circleId of [club, NO_CIRCLE, 'not-an-id', '']) {
      for (const [, handler, body] of NAMED) {
        expect(await call(CAT, handler(circleId), body)).toEqual(DENIED);
      }
      expect(await call(CAT, at(meRoute.DELETE, circleId))).toEqual({ body: null, status: 204 });
    }
    // In it, but not in charge.
    for (const [name, handler, body] of NAMED) {
      if (!FOR_EVERY_MEMBER.includes(name)) expect(await call(BEN, handler(club), body)).toEqual(DENIED);
    }
    expect(await summary(ANA)).toEqual(before);
  });

  it('gives each movie once, with only its own people for each circle', async () => {
    expect(await call(ANA, moviesRoute.GET)).toEqual({ body: { movies: [] }, status: 200 });
    const { club, family } = await twoCircles();
    world.setWants(ANA, [1, 2, 3]);
    world.setWants(BEN, [1, 3]);
    world.setWants(CAT, [2, 3]);
    const [ben, benjamin, cat] = [
      world.memberIdOf(BEN, club), world.memberIdOf(BEN, family), world.memberIdOf(CAT, family),
    ];

    expect(await moviesOf(ANA)).toEqual([
      [103, [club, [ben], false], [family, [benjamin, cat], false]],
      [101, [club, [ben], false], [family, [benjamin], false]],
      [102, [family, [cat], false]],
    ]);
    // Older builds know the names in the first circle only.
    expect((await call(ANA, oldMoviesRoute.GET)).body.movies).toMatchObject([
      { alreadyKnown: false, memberIds: [ben], movie: { tmdbId: 103 } }, { memberIds: [ben], movie: { tmdbId: 101 } },
    ]);
    expect(await moviesOf(CAT)).toEqual([
      [103, [family, [world.memberIdOf(ANA, family), benjamin], false]],
      [102, [family, [world.memberIdOf(ANA, family)], false]],
    ]);
  });

  it('counts a list in one circle, and not in the other', async () => {
    const { club, family } = await twoCircles();
    const friday = world.addSharedList('Friday', [ANA, BEN], [1]);
    const count = (who: string, circleId: string, counts: unknown) =>
      call(who, listAt(circleId, friday), { counts });

    expect(await count(ANA, family, true)).toEqual({ body: null, status: 204 });
    expect(await countedIn(ANA, family)).toEqual([['Friday', true]]);
    expect(await countedIn(ANA, club)).toEqual([['Friday', false]]);
    expect(await countedIn(BEN, family)).toEqual([['Friday', false]]);
    // Counted by Ben too, but in the other circle.
    await count(BEN, club, true);
    expect(await moviesOf(ANA)).toEqual([]);
    await count(BEN, family, true);
    expect(await moviesOf(ANA)).toEqual([[101, [family, [world.memberIdOf(BEN, family)], true]]]);
    expect((await call(ANA, oldMoviesRoute.GET)).body).toEqual({ movies: [] });
    await count(ANA, family, false);
    expect(await moviesOf(ANA)).toEqual([]);

    // The older routes choose for the first circle.
    const old: Handler = (request) =>
      oldListRoute.PUT(request, { params: Promise.resolve({ watchlistId: friday }) });
    expect((await call(ANA, old, { counts: true })).status).toBe(204);
    expect((await call(ANA, oldListsRoute.GET)).body)
      .toEqual({ lists: [{ counts: true, id: friday, name: 'Friday' }] });
    expect(await countedIn(ANA, club)).toEqual([['Friday', true]]);
    expect(await countedIn(ANA, family)).toEqual([['Friday', false]]);

    expect(await count(CAT, family, true))
      .toMatchObject({ body: { code: 'list_not_found' }, status: 404 });
    expect(await count(ANA, family, 'true'))
      .toMatchObject({ body: { code: 'invalid_input' }, status: 400 });
  });

  it('never says that anyone is in another circle', async () => {
    const { club, clubToken, family, familyToken } = await twoCircles();
    answers = [];
    await call(ANA, oldRoute.GET);
    await call(ANA, at(meRoute.PATCH, club), { name: 'Ana' });
    await call(ANA, at(circleRoute.PATCH, club), { name: 'Film club' });
    await call(CAT, previewRoute.POST, { token: clubToken });
    await join(BEN, clubToken, 'Ben');
    expect(answers.join()).not.toMatch(new RegExp(`${family}|Family|Mum|Benjamin`));

    answers = [];
    await call(CAT, circlesRoute.GET);
    await join(CAT, familyToken, 'Cat');
    expect(answers.join()).not.toMatch(new RegExp(`${club}|Film club|Ana|Ben"`));
  });

  it('keeps the older routes on the first circle', async () => {
    const { club, clubToken, family, familyToken } = await twoCircles();

    expect((await call(BEN, oldRoute.GET)).body.circle).toMatchObject({ id: club, name: 'Film club' });
    expect((await call(ANA, oldRoute.PATCH, { name: 'Matinee' })).body.circle.id).toBe(club);
    expect((await call(BEN, oldMeRoute.PATCH, { name: 'Benny' })).body.circle.id).toBe(club);
    expect(await summary(BEN)).toEqual(['Matinee: Ana, Benny*', 'Family: Mum, Benjamin*, Cat']);

    // Starting and joining are refused, also into the circle an older build can't show.
    const solo = await link(CAT, await start(CAT, 'Work', 'Cat'));
    expect(await call(BEN, oldRoute.POST, { memberName: 'Ben', name: 'Third' })).toMatchObject(IN_ONE);
    for (const token of [solo, familyToken]) {
      expect(await call(BEN, oldJoinRoute.POST, { memberName: 'Ben', token })).toMatchObject(IN_ONE);
    }
    expect(await call(BEN, oldJoinRoute.POST, { memberName: 'Ben', token: clubToken }))
      .toMatchObject({ body: { circle: { id: club }, joined: false }, status: 200 });
    expect(await list(BEN)).toHaveLength(2);
    expect(await alreadyJoined(BEN, familyToken)).toBe(true);

    const fresh = tokenOf((await call(ANA, oldInviteRoute.POST)).body);
    expect((await call(CAT, previewRoute.POST, { token: clubToken })).status).toBe(404);
    expect((await call(ANA, oldInviteRoute.DELETE)).status).toBe(204);
    expect((await call(CAT, previewRoute.POST, { token: fresh })).status).toBe(404);
    expect(await alreadyJoined(BEN, familyToken)).toBe(true);

    const remove = (memberId: string): Handler => (request) =>
      oldMemberRoute.DELETE(request, { params: Promise.resolve({ memberId }) });
    expect((await call(ANA, remove(world.memberIdOf(BEN, family)))).status).toBe(404);
    expect((await call(ANA, remove(world.memberIdOf(BEN, club)))).status).toBe(200);
    expect(await summary(BEN)).toEqual(['Family: Mum, Benjamin*, Cat']);

    // Once the first is left, the next one takes its place.
    expect((await call(ANA, oldMeRoute.DELETE)).status).toBe(204);
    expect((await call(ANA, oldRoute.GET)).body.circle.id).toBe(family);
  });
});
