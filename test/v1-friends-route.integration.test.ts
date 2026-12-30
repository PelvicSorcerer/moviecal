import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { hashWatchlistInviteToken } from '../src/lib/watchlist';
import { buildWatchlistRow } from './support';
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

import * as circleRoute from '../src/app/api/v1/friends/route';
import * as inviteRoute from '../src/app/api/v1/friends/invite/route';
import * as joinRoute from '../src/app/api/v1/friends/join/route';
import * as listsRoute from '../src/app/api/v1/friends/lists/route';
import * as listRoute from '../src/app/api/v1/friends/lists/[watchlistId]/route';
import * as meRoute from '../src/app/api/v1/friends/me/route';
import * as memberRoute from '../src/app/api/v1/friends/members/[memberId]/route';
import * as moviesRoute from '../src/app/api/v1/friends/movies/route';
import * as previewRoute from '../src/app/api/v1/friends/preview/route';

const ANA = 'account-ana';
const BEN = 'account-ben';
const CAT = 'account-cat';
const DENIED = { code: 'access_denied', error: 'Friends circle access denied.' };
const UNAVAILABLE = { code: 'invite_unavailable', error: 'Invite link is invalid or expired.' };
const MOVIES = [
  { ...buildWatchlistRow(603).movie!, id: 1, release_date: '2027-03-01', tmdb_id: 101 },
  { ...buildWatchlistRow(603).movie!, id: 2, release_date: null, tmdb_id: 102 },
  { ...buildWatchlistRow(603).movie!, id: 3, release_date: '2027-01-01', tmdb_id: 103 },
];

let world = createFriendsWorld(MOVIES);
/** Every answer a test got, to check what none of them may hold. */
let answers: string[] = [];

type Handler = (request: Request) => Promise<Response>;

async function call(who: string | null, handler: Handler, body?: unknown) {
  mocks.resolveAuthTokensWithClient.mockResolvedValue({
    refreshedSession: null,
    shouldClearCookies: false,
    user: who ? { email: `${who}@example.com`, id: who } : null,
  });
  mocks.createSupabaseFriendsRepository.mockReturnValue(world.repositoryFor(who ?? ''));
  const response = await handler(new Request('https://moviecal.test/api/v1/friends', {
    body: typeof body === 'string' ? body : JSON.stringify(body),
    headers: { authorization: 'Bearer valid-token' },
    method: 'POST',
  }));
  const text = await response.text();
  answers.push(text);

  return { body: text ? JSON.parse(text) : null, status: response.status };
}

const show = (who: string) => call(who, circleRoute.GET);
const create = (who: string, memberName: unknown = 'Ana', name: unknown = 'Film club') =>
  call(who, circleRoute.POST, { memberName, name });
const newLink = async (who: string) => {
  const { body } = await call(who, inviteRoute.POST);

  return new URL(body.inviteUrl).pathname.split('/').pop()!;
};
const preview = (who: string, token: unknown) => call(who, previewRoute.POST, { token });
const join = (who: string, token: unknown, memberName: unknown = 'Ben') =>
  call(who, joinRoute.POST, { memberName, token });
const remove = (who: string, memberId: string) => call(who, (request) =>
  memberRoute.DELETE(request, { params: Promise.resolve({ memberId }) }));
const setCounts = (who: string | null, watchlistId: string, body: unknown) => call(who, (request) =>
  listRoute.PUT(request, { params: Promise.resolve({ watchlistId }) }), body);
const listsOf = async (who: string) => (await call(who, listsRoute.GET)).body.lists;
const sharedOf = async (who: string) => (await call(who, moviesRoute.GET)).body.movies
  .map(({ alreadyKnown, memberIds, movie }: {
    alreadyKnown: boolean; memberIds: string[]; movie: { tmdbId: number };
  }) => [movie.tmdbId, memberIds, alreadyKnown]);
const names = async (who: string) => (await show(who)).body.circle
  ?.members.map(({ name }: { name: string }) => name) ?? null;

async function circleOf(...others: Array<[string, string]>) {
  await create(ANA);
  const token = await newLink(ANA);
  for (const [who, name] of others) expect((await join(who, token, name)).status).toBe(200);

  return token;
}

const EVERY_ROUTE: Array<[string, Handler]> = [
  ['GET friends', circleRoute.GET],
  ['POST friends', circleRoute.POST],
  ['PATCH friends', circleRoute.PATCH],
  ['PATCH me', meRoute.PATCH],
  ['DELETE me', meRoute.DELETE],
  ['POST invite', inviteRoute.POST],
  ['DELETE invite', inviteRoute.DELETE],
  ['POST preview', previewRoute.POST],
  ['POST join', joinRoute.POST],
  ['GET movies', moviesRoute.GET],
  ['GET lists', listsRoute.GET],
  ['PUT list', (request) =>
    listRoute.PUT(request, { params: Promise.resolve({ watchlistId: 'x' }) })],
  ['DELETE member', (request) =>
    memberRoute.DELETE(request, { params: Promise.resolve({ memberId: 'x' }) })],
];

describe('v1 friends routes (mobile Bearer surface)', () => {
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

  it.each(EVERY_ROUTE)('%s answers 401 before anything is read', async (_name, handler) => {
    const invalid = await call(null, handler);
    const cookieOnly = await handler(new Request('https://moviecal.test/api/v1/friends', {
      headers: { cookie: 'sb-access-token=valid-token' }, method: 'POST',
    }));

    expect(invalid).toEqual({ body: { error: 'Unauthorized.' }, status: 401 });
    expect(cookieOnly.status).toBe(401);
    expect(mocks.createSupabaseFriendsRepository).not.toHaveBeenCalled();
  });

  it('creates a circle and shows it to each person as theirs', async () => {
    expect(await show(ANA)).toEqual({ body: { circle: null }, status: 200 });

    const created = await create(ANA, ' Ana  B ', '  Film \n club ');
    expect(created.status).toBe(201);
    expect(created.body).toEqual({
      circle: {
        id: world.circleIdOf(ANA),
        isInCharge: true,
        members: [{
          id: world.memberIdOf(ANA),
          isYou: true,
          joinedAt: expect.stringMatching(/^2026-12-27T.*Z$/),
          name: 'Ana B',
        }],
        name: 'Film club',
      },
    });

    const joined = await join(BEN, await newLink(ANA));
    expect(joined.status).toBe(200);
    expect(joined.body).toMatchObject({
      circle: { isInCharge: false, members: [{ isYou: false, name: 'Ana B' }, { isYou: true, name: 'Ben' }] },
      joined: true,
    });
    expect((await show(BEN)).body.circle).toEqual(joined.body.circle);
    expect((await show(CAT)).body).toEqual({ circle: null });
  });

  it.each([
    undefined, null, 42, '', '  \n', '\u200b', 'tab\u0000', 'x'.repeat(81),
  ])('answers 400 for the name %j', async (name) => {
    for (const attempt of [
      await create(ANA, 'Ana', name ?? null),
      await create(ANA, name ?? null),
    ]) {
      expect(attempt).toMatchObject({ body: { code: 'invalid_input' }, status: 400 });
    }
    expect((await show(ANA)).body.circle).toBeNull();

    const token = await circleOf([BEN, 'Ben']);
    expect((await join(CAT, token, name ?? null)).status).toBe(400);
    expect((await call(ANA, circleRoute.PATCH, { name })).status).toBe(400);
    expect((await call(BEN, meRoute.PATCH, { name })).status).toBe(400);
    expect(await names(ANA)).toEqual(['Ana', 'Ben']);
  });

  it('answers 400 for a body that is not JSON', async () => {
    expect((await call(ANA, circleRoute.POST, 'not json')).status).toBe(400);
    expect((await call(ANA, circleRoute.POST, '[]')).status).toBe(400);
  });

  it('lets everyone rename themselves and only the person in charge rename the circle', async () => {
    await circleOf([BEN, 'Ben']);

    expect((await call(BEN, meRoute.PATCH, { name: 'Benny' })).body.circle.members)
      .toMatchObject([{ name: 'Ana' }, { name: 'Benny' }]);
    expect((await call(ANA, circleRoute.PATCH, { name: 'Matinee' })).body.circle.name).toBe('Matinee');
    expect(await call(BEN, circleRoute.PATCH, { name: 'Mine' })).toEqual({ body: DENIED, status: 403 });
    expect((await show(BEN)).body.circle.name).toBe('Matinee');
  });

  it('refuses a member and someone in no circle in the same words', async () => {
    await circleOf([BEN, 'Ben']);

    for (const who of [BEN, CAT]) {
      for (const attempt of [
        await call(who, circleRoute.PATCH, { name: 'Mine' }),
        await call(who, inviteRoute.POST),
        await call(who, inviteRoute.DELETE),
        await remove(who, world.memberIdOf(ANA)),
        await remove(who, 'nobody'),
      ]) {
        expect(attempt).toEqual({ body: DENIED, status: 403 });
      }
    }
    expect(await call(CAT, meRoute.PATCH, { name: 'Cat' })).toEqual({ body: DENIED, status: 403 });
    expect(await names(ANA)).toEqual(['Ana', 'Ben']);
  });

  it('previews a link without joining', async () => {
    const token = await circleOf([BEN, 'Ben']);
    const circle = { memberNames: ['Ana', 'Ben'], name: 'Film club' };

    expect(await preview(CAT, token)).toEqual({ body: { alreadyJoined: false, circle }, status: 200 });
    expect(await preview(BEN, token)).toEqual({ body: { alreadyJoined: true, circle }, status: 200 });
    expect((await show(CAT)).body.circle).toBeNull();
  });

  it('gives the link the public address and seven days', async () => {
    await create(ANA);
    const { body, status } = await call(ANA, inviteRoute.POST);

    expect(status).toBe(201);
    expect(Object.keys(body).sort()).toEqual(['expiresAt', 'inviteUrl']);
    expect(body.inviteUrl).toMatch(/^https:\/\/moviecal\.test\/friends\/join\/[\w-]{32}$/);
    expect(body.expiresAt).toMatch(/Z$/);
  });

  it('gives malformed, unknown, replaced, revoked and expired links one answer', async () => {
    await create(ANA);
    const replaced = await newLink(ANA);
    const revoked = await newLink(ANA);
    expect((await call(ANA, inviteRoute.DELETE)).status).toBe(204);
    expect((await call(ANA, inviteRoute.DELETE)).status).toBe(204);
    const expired = await newLink(ANA);
    world.expireLinks();

    for (const token of [undefined, 42, '', 'short', 'x'.repeat(32), replaced, revoked, expired]) {
      for (const attempt of [await preview(BEN, token), await join(BEN, token)]) {
        expect(attempt).toEqual({ body: UNAVAILABLE, status: 404 });
      }
    }
    expect((await show(BEN)).body.circle).toBeNull();
  });

  it('tells a second circle and a full circle apart, and joins twice without a change', async () => {
    const token = await circleOf([BEN, 'Ben']);
    await create(CAT, 'Cat');

    for (const attempt of [await join(CAT, token), await create(CAT, 'Cat')]) {
      expect(attempt).toMatchObject({ body: { code: 'already_in_circle' }, status: 409 });
    }
    expect((await join(BEN, token, 'Benjamin')).body).toMatchObject({ joined: false });
    expect(await names(ANA)).toEqual(['Ana', 'Ben']);

    for (let index = 0; index < 18; index += 1) await join(`account-${index}`, token, 'Someone');
    expect(await join('account-late', token)).toMatchObject({
      body: { code: 'circle_full' }, status: 409,
    });
  });

  it('removes someone and replaces the link they could come back with', async () => {
    const token = await circleOf([BEN, 'Ben'], [CAT, 'Cat']);

    expect(await remove(ANA, world.memberIdOf(ANA))).toMatchObject({ status: 400 });
    expect(await remove(ANA, 'nobody')).toMatchObject({ body: { code: 'member_not_found' }, status: 404 });
    expect((await preview(BEN, token)).status).toBe(200);

    // The app writes ids in capitals.
    const removed = await remove(ANA, world.memberIdOf(BEN).toUpperCase());
    expect(removed.status).toBe(200);
    expect(await names(ANA)).toEqual(['Ana', 'Cat']);
    expect((await show(BEN)).body.circle).toBeNull();
    expect(await join(BEN, token)).toEqual({ body: UNAVAILABLE, status: 404 });

    const fresh = new URL(removed.body.invite.inviteUrl).pathname.split('/').pop();
    expect((await join(BEN, fresh)).status).toBe(200);

    // With no live link there is nothing to replace, and none is made.
    await call(ANA, inviteRoute.DELETE);
    expect((await remove(ANA, world.memberIdOf(BEN))).body).toEqual({ invite: null });
  });

  it('keeps the person when the link cannot be replaced', async () => {
    await circleOf([BEN, 'Ben']);
    const repository = world.repositoryFor(ANA);
    const removeMember = vi.spyOn(repository, 'removeMember');
    const failing = { ...repository, rotateInviteLink: async () => { throw new Error('secret'); } };
    vi.spyOn(world, 'repositoryFor').mockReturnValue(failing);

    expect(await remove(ANA, world.memberIdOf(BEN)))
      .toEqual({ body: { error: 'Internal server error.' }, status: 500 });
    expect(removeMember).not.toHaveBeenCalled();
  });

  it('passes charge on when the longest member leaves, and leaving twice is fine', async () => {
    await circleOf([BEN, 'Ben'], [CAT, 'Cat']);

    expect((await call(ANA, meRoute.DELETE)).status).toBe(204);
    expect((await call(ANA, meRoute.DELETE)).status).toBe(204);
    expect((await show(BEN)).body.circle.isInCharge).toBe(true);
    expect((await show(CAT)).body.circle.isInCharge).toBe(false);
    expect((await call(BEN, inviteRoute.POST)).status).toBe(201);
  });

  it('lists only movies the caller wants too, soonest first, until someone goes', async () => {
    await circleOf([BEN, 'Ben'], [CAT, 'Cat']);
    world.setWants(ANA, [1, 2, 3]);
    world.setWants(BEN, [1, 2, 3, 4]);
    world.setWants(CAT, [3]);
    const [ben, cat] = [world.memberIdOf(BEN), world.memberIdOf(CAT)];

    const { body } = await call(ANA, moviesRoute.GET);
    expect(body.movies.map(({ memberIds, movie }: {
      memberIds: string[]; movie: { tmdbId: number };
    }) => [movie.tmdbId, memberIds])).toEqual([[103, [ben, cat]], [101, [ben]], [102, [ben]]]);
    expect(Object.keys(body.movies[0].movie).sort())
      .toEqual(['id', 'nearHome', 'overview', 'posterPath', 'releaseDate', 'showtimesDates', 'theaterStatus', 'title', 'tmdbId']);

    await call(BEN, meRoute.DELETE);
    expect((await call(ANA, moviesRoute.GET)).body.movies).toMatchObject([{ memberIds: [cat] }]);
    expect((await call(BEN, moviesRoute.GET)).body).toEqual({ movies: [] });
  });

  it('lists the caller’s own shared lists by name, all off at first', async () => {
    await circleOf([BEN, 'Ben']);
    expect(await call(ANA, listsRoute.GET)).toEqual({ body: { lists: [] }, status: 200 });
    const second = world.addSharedList('Movie night', [ANA, BEN], [1]);
    const first = world.addSharedList('Family', [CAT, ANA], [2]);

    expect(await listsOf(ANA)).toEqual([
      { counts: false, id: first, name: 'Family' },
      { counts: false, id: second, name: 'Movie night' },
    ]);
    await setCounts(ANA, second, { counts: true });
    expect(await listsOf(ANA)).toMatchObject([{ counts: false }, { counts: true }]);
    // Ben is on the list too, but hears nothing of Ana's choice or other list.
    expect(await listsOf(BEN)).toEqual([{ counts: false, id: second, name: 'Movie night' }]);
  });

  it('counts a list from the next request until it is turned off, as often as asked', async () => {
    await circleOf([BEN, 'Ben']);
    const list = world.addSharedList('Movie night', [ANA], [1, 2]);
    world.setWants(BEN, [1]);
    expect(await sharedOf(ANA)).toEqual([]);

    // The app writes ids in capitals.
    for (const id of [list.toUpperCase(), list]) {
      expect(await setCounts(ANA, id, { counts: true })).toEqual({ body: null, status: 204 });
      expect(await sharedOf(ANA)).toEqual([[101, [world.memberIdOf(BEN)], false]]);
      expect(await sharedOf(BEN)).toEqual([[101, [world.memberIdOf(ANA)], false]]);
    }
    for (let time = 0; time < 2; time += 1) {
      expect((await setCounts(ANA, list, { counts: false })).status).toBe(204);
      expect(await sharedOf(ANA)).toEqual([]);
      expect(await sharedOf(BEN)).toEqual([]);
    }
    expect(answers.join()).not.toContain('Movie night');
  });

  it('says which movies are no news, and still returns them', async () => {
    await circleOf([BEN, 'Ben'], [CAT, 'Cat']);
    const list = world.addSharedList('Movie night', [ANA, BEN], [1, 3]);
    world.setWants(CAT, [1]);
    for (const who of [ANA, BEN]) await setCounts(who, list, { counts: true });
    const [ben, cat] = [world.memberIdOf(BEN), world.memberIdOf(CAT)];

    expect(await sharedOf(ANA)).toEqual([[103, [ben], true], [101, [ben, cat], false]]);
  });

  it('forgets the choice when someone leaves the circle', async () => {
    const token = await circleOf([BEN, 'Ben']);
    const list = world.addSharedList('Movie night', [BEN], [1]);
    await setCounts(BEN, list, { counts: true });
    await call(BEN, meRoute.DELETE);
    await join(BEN, token);

    expect(await listsOf(BEN)).toMatchObject([{ counts: false }]);
  });

  it('refuses a list that can’t be chosen, a bad body and someone in no circle', async () => {
    await circleOf([BEN, 'Ben']);
    const mine = world.addSharedList('Movie night', [ANA, CAT], [1]);
    const notFound = { code: 'list_not_found', error: 'Shared list not found.' };

    for (const id of [mine, '00000000-0000-4000-8000-000000000000', 'not-an-id']) {
      expect(await setCounts(BEN, id, { counts: true })).toEqual({ body: notFound, status: 404 });
      expect(await setCounts(CAT, id, { counts: true })).toEqual({ body: DENIED, status: 403 });
    }
    expect(await call(CAT, listsRoute.GET)).toEqual({ body: DENIED, status: 403 });
    for (const body of [undefined, 'not json', '[]', {}, { counts: null }, { counts: 'true' }, { counts: 1 }]) {
      expect(await setCounts(ANA, mine, body))
        .toMatchObject({ body: { code: 'invalid_input' }, status: 400 });
    }
    expect(await listsOf(ANA)).toMatchObject([{ counts: false }]);
  });

  describe('for someone in two circles', () => {
    /** Ana runs both and Ben is in both, under other names. Cat's first is the second one. */
    async function twoCircles() {
      const token = await circleOf([BEN, 'Ben']);
      const familyToken = 'f'.repeat(32);
      const [ana, ben, cat] = [ANA, BEN, CAT].map((who) => world.repositoryFor(who));
      const family = await ana.createAnotherCircle('Family', 'Mum');
      await ana.rotateInviteLink(family, hashWatchlistInviteToken(familyToken));
      await ben.joinAnotherCircle(hashWatchlistInviteToken(familyToken), 'Benjamin');
      await cat.joinAnotherCircle(hashWatchlistInviteToken(familyToken), 'Cat');

      return { club: world.circleIdOf(ANA), family, familyToken, token };
    }
    const circlesOf = async (who: string) => (await world.repositoryFor(who).listOwnCircles(who))
      .map(({ members, name }) => [name, members.map((member) => member.name).join()]);

    it('shows and changes the first one, and never mentions the other', async () => {
      const { club, token } = await twoCircles();

      expect((await show(BEN)).body.circle).toMatchObject({ id: club, name: 'Film club' });
      expect((await call(BEN, meRoute.PATCH, { name: 'Benny' })).body.circle.id).toBe(club);
      expect((await call(ANA, circleRoute.PATCH, { name: 'Matinee' })).body.circle.id).toBe(club);
      expect((await join(BEN, token)).body).toMatchObject({ circle: { id: club }, joined: false });
      expect((await preview(CAT, token)).body.alreadyJoined).toBe(false);
      expect(answers.join()).not.toMatch(/Family|Mum|Benjamin/);
      expect(await circlesOf(BEN)).toEqual([['Matinee', 'Ana,Benny'], ['Family', 'Mum,Benjamin,Cat']]);
    });

    it('refuses to start or join one more, and knows the links to both', async () => {
      const { familyToken, token } = await twoCircles();
      await create('account-dan', 'Dan', 'Work');
      const work = await newLink('account-dan');

      // The link to their second circle too: an older build would show it as their only one.
      for (const attempt of [
        await create(BEN), await join(BEN, work), await join(BEN, familyToken),
      ]) {
        expect(attempt).toMatchObject({ body: { code: 'already_in_circle' }, status: 409 });
      }
      for (const known of [token, familyToken]) {
        expect((await preview(BEN, known)).body.alreadyJoined).toBe(true);
      }
      expect((await preview(BEN, work)).body.alreadyJoined).toBe(false);
      expect(await circlesOf(BEN)).toHaveLength(2);
    });

    it('replaces links, removes and leaves in the first one, until the next takes its place', async () => {
      const { club, family, familyToken, token } = await twoCircles();

      expect(await remove(ANA, world.memberIdOf(BEN, family)))
        .toMatchObject({ body: { code: 'member_not_found' }, status: 404 });
      expect((await remove(ANA, world.memberIdOf(BEN, club))).status).toBe(200);
      expect((await call(ANA, inviteRoute.DELETE)).status).toBe(204);
      expect((await preview(CAT, token)).status).toBe(404);
      expect((await preview(CAT, familyToken)).status).toBe(200);
      expect(await circlesOf(BEN)).toEqual([['Family', 'Mum,Benjamin,Cat']]);

      expect((await call(ANA, meRoute.DELETE)).status).toBe(204);
      expect((await show(ANA)).body.circle).toMatchObject({ id: family, isInCharge: true });
    });
  });
});
