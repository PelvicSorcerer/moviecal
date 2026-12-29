import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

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

import * as namedInviteRoute from '../src/app/api/friends/circles/[circleId]/invite/route';
import * as namedListRoute from '../src/app/api/friends/circles/[circleId]/lists/[watchlistId]/route';
import * as namedListsRoute from '../src/app/api/friends/circles/[circleId]/lists/route';
import * as namedMeRoute from '../src/app/api/friends/circles/[circleId]/me/route';
import * as namedMemberRoute from '../src/app/api/friends/circles/[circleId]/members/[memberId]/route';
import * as namedCircleRoute from '../src/app/api/friends/circles/[circleId]/route';
import * as joinRoute from '../src/app/api/friends/circles/join/route';
import * as circlesRoute from '../src/app/api/friends/circles/route';
import { FriendsError } from '../src/lib/friends';
import { hashWatchlistInviteToken } from '../src/lib/watchlist';

const ANA = 'account-ana';
const BEN = 'account-ben';
const CAL = 'account-cal';
const DENIED = { code: 'access_denied', error: 'Friends circle access denied.' };
const COOKIES = 'moviecal-access-token=access; moviecal-refresh-token=refresh';

type Handler = (request: NextRequest) => Promise<Response>;

let world = createFriendsWorld();

const send = (handler: Handler, headers: Record<string, string>, body?: unknown) =>
  handler(new NextRequest('https://moviecal-nine.vercel.app/api/friends', {
    body: JSON.stringify(body), headers, method: 'POST',
  }));

async function call(who: string | null, handler: Handler, body?: unknown) {
  mocks.resolveAuthTokensWithClient.mockResolvedValue({
    refreshedSession: null,
    shouldClearCookies: false,
    user: who ? { email: `${who}@example.com`, id: who } : null,
  });
  mocks.createSupabaseFriendsRepository.mockReturnValue(world.repositoryFor(who ?? ''));
  const response = await send(handler, { cookie: COOKIES }, body);
  const text = await response.text();
  // No answer may name an account.
  expect(text).not.toMatch(/account-|@example|userId|user_id|email/);

  return { body: text ? JSON.parse(text) : null, status: response.status };
}

/** The routes of one circle. */
function routesOf(circleId: string) {
  const at = <P extends object>(
    handler: (request: NextRequest, context: { params: Promise<P & { circleId: string }> }) => Promise<Response>,
    params: P,
  ): Handler => (request) => handler(request, { params: Promise.resolve({ ...params, circleId }) });

  return {
    choose: (watchlistId: string) => at(namedListRoute.PUT, { watchlistId }),
    get: at(namedCircleRoute.GET, {}),
    invite: at(namedInviteRoute.POST, {}),
    leave: at(namedMeRoute.DELETE, {}),
    lists: at(namedListsRoute.GET, {}),
    remove: (memberId: string) => at(namedMemberRoute.DELETE, { memberId }),
    rename: at(namedCircleRoute.PATCH, {}),
    renameMe: at(namedMeRoute.PATCH, {}),
  };
}

async function startCircle(who: string, memberName: string, name: string) {
  const { body } = await call(who, circlesRoute.POST, { memberName, name });

  return routesOf(body.circle.id);
}

async function circleOfTwo() {
  const club = await startCircle(ANA, 'Ana', 'Film club');
  const inviteUrl: string = (await call(ANA, club.invite)).body.inviteUrl;
  const token = inviteUrl.split('/').pop()!;
  await world.repositoryFor(BEN).joinCircle(hashWatchlistInviteToken(token), 'Ben');

  return { club, inviteUrl, token };
}

const EVERY_ROUTE: Array<[string, Handler]> = [
  ['GET circles', circlesRoute.GET],
  ['POST circles', circlesRoute.POST],
  ['POST join', joinRoute.POST],
  ['GET one circle', routesOf('x').get],
  ['PATCH one circle', routesOf('x').rename],
  ['PATCH one circle’s me', routesOf('x').renameMe],
  ['DELETE one circle’s me', routesOf('x').leave],
  ['POST one circle’s invite', routesOf('x').invite],
  ['DELETE one circle’s member', routesOf('x').remove('x')],
  ['GET one circle’s lists', routesOf('x').lists],
  ['PUT one circle’s list', routesOf('x').choose('x')],
];

describe('the website’s friends routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    world = createFriendsWorld();
  });

  it.each(EVERY_ROUTE)('%s needs the session cookies, and takes no bearer token', async (_name, handler) => {
    expect(await call(null, handler)).toEqual({ body: { error: 'Authentication required.' }, status: 401 });

    mocks.resolveAuthTokensWithClient.mockImplementation(async (_client, tokens) => ({
      refreshedSession: null, shouldClearCookies: false, user: tokens ? { id: ANA } : null,
    }));
    expect((await send(handler, { authorization: 'Bearer valid-token' })).status).toBe(401);
    expect(mocks.createSupabaseFriendsRepository).not.toHaveBeenCalled();
  });

  it('starts a circle and shows it, and refuses a missing name', async () => {
    expect(await call(ANA, circlesRoute.GET)).toEqual({ body: { circles: [] }, status: 200 });
    const started = await call(ANA, circlesRoute.POST, { memberName: ' Ana ', name: 'Film  club' });

    expect(started.status).toBe(201);
    expect(started.body.circle).toMatchObject({
      isInCharge: true, members: [{ isYou: true, name: 'Ana' }], name: 'Film club',
    });
    expect((await call(ANA, circlesRoute.GET)).body).toEqual({ circles: [started.body.circle] });
    expect(await call(ANA, circlesRoute.POST, { memberName: '', name: 'Another' }))
      .toMatchObject({ body: { code: 'invalid_input' }, status: 400 });
  });

  it('gives the link once, on the public address, and then says only that there is one', async () => {
    const { club, inviteUrl, token } = await circleOfTwo();

    expect(inviteUrl).toMatch(/^https:\/\/moviecal\.pelvicsorcerer\.com\/friends\/join\/[\w-]+$/);
    const shown = await call(ANA, club.get);
    expect(shown.body.hasInvite).toBe(true);
    expect(JSON.stringify(shown.body)).not.toContain(token);
    // Someone not in charge isn't told.
    expect((await call(BEN, club.get)).body.hasInvite).toBe(false);

    world.expireLinks();
    expect((await call(ANA, club.get)).body.hasInvite).toBe(false);
  });

  it('lets only the person in charge invite, rename and remove', async () => {
    const { club, inviteUrl } = await circleOfTwo();
    const refused = { body: DENIED, status: 403 };

    expect(await call(BEN, club.invite)).toEqual(refused);
    expect(await call(BEN, club.rename, { name: 'Mine' })).toEqual(refused);
    expect(await call(BEN, club.remove(world.memberIdOf(ANA)))).toEqual(refused);

    expect((await call(ANA, club.rename, { name: 'Movie club' })).body.circle.name).toBe('Movie club');
    expect(await call(ANA, club.remove('nobody'))).toMatchObject({ body: { code: 'member_not_found' }, status: 404 });
    const removed = await call(ANA, club.remove(world.memberIdOf(BEN)));
    expect(removed.status).toBe(200);
    expect(removed.body.invite.inviteUrl).not.toBe(inviteUrl);
    expect((await call(BEN, club.get)).body.circle).toBeNull();
  });

  it('lets anyone change their own name and leave', async () => {
    const { club } = await circleOfTwo();
    const renamed = await call(BEN, club.renameMe, { name: 'Benny' });

    expect(renamed.body.circle.members.map(({ name }: { name: string }) => name)).toEqual(['Ana', 'Benny']);
    expect((await call(ANA, club.leave)).status).toBe(204);
    expect((await call(BEN, club.get)).body.circle.isInCharge).toBe(true);
    expect(await call(ANA, club.renameMe, { name: 'Ana' })).toEqual({ body: DENIED, status: 403 });
  });

  it('lets someone choose which of their own shared lists count, and only for themselves', async () => {
    const { club } = await circleOfTwo();
    const shared = world.addSharedList('Friday', [ANA, BEN], [1]);
    const bens = world.addSharedList('Ben’s', [BEN], [2]);
    const missing = { body: { code: 'list_not_found' }, status: 404 };

    expect(await call(ANA, club.choose(shared), { counts: true })).toEqual({ body: null, status: 204 });
    expect((await call(ANA, club.lists)).body).toEqual({ lists: [{ counts: true, id: shared, name: 'Friday' }] });
    expect((await call(BEN, club.lists)).body.lists.map(({ counts }: { counts: boolean }) => counts))
      .toEqual([false, false]);

    expect(await call(ANA, club.choose(bens), { counts: true })).toMatchObject(missing);
    expect(await call(ANA, club.choose('nothing'), { counts: true })).toMatchObject(missing);
    expect(await call(ANA, club.choose(shared), { counts: 'yes' }))
      .toMatchObject({ body: { code: 'invalid_input' }, status: 400 });

    await call(ANA, club.leave);
    expect(await call(ANA, club.lists)).toEqual({ body: DENIED, status: 403 });
    expect(await call(ANA, club.choose(shared), { counts: false })).toEqual({ body: DENIED, status: 403 });
  });

  it('joins with the link and a name, once', async () => {
    const club = await startCircle(ANA, 'Ana', 'Film club');
    const token = (await call(ANA, club.invite)).body.inviteUrl.split('/').pop();

    expect(await call(BEN, joinRoute.POST, { memberName: ' ', token }))
      .toMatchObject({ body: { code: 'invalid_input' }, status: 400 });
    const joined = await call(BEN, joinRoute.POST, { memberName: ' Ben ', token });
    expect(joined).toMatchObject({
      body: { circle: { isInCharge: false, members: [{ name: 'Ana' }, { isYou: true, name: 'Ben' }] }, joined: true },
      status: 200,
    });
    expect(JSON.stringify(joined.body)).not.toContain(token);

    const again = await call(BEN, joinRoute.POST, { memberName: 'Benny', token });
    expect(again).toEqual({ body: { ...joined.body, joined: false }, status: 200 });
  });

  it('gives one answer for a malformed, made-up, replaced or expired link', async () => {
    const { club, token: replaced } = await circleOfTwo();
    const current = (await call(ANA, club.invite)).body.inviteUrl.split('/').pop();
    world.expireLinks();
    const answers = [];

    for (const token of [undefined, 'short', 'made-up-token-for-tests', replaced, current]) {
      answers.push(await call(CAL, joinRoute.POST, { memberName: 'Cal', token }));
    }

    expect(answers[0]).toMatchObject({ body: { code: 'invite_unavailable' }, status: 404 });
    expect(answers).toEqual(answers.map(() => answers[0]));
  });

  it('starts a second circle and joins a third, and changes nothing in the first', async () => {
    const { club, token } = await circleOfTwo();
    const own = await startCircle(CAL, 'Cal', 'Family');
    const shared = world.addSharedList('Friday', [CAL], [1]);
    await call(CAL, own.choose(shared), { counts: true });
    const look = async () => [(await call(CAL, own.get)).body, (await call(CAL, own.lists)).body];
    const before = await look();

    const second = await startCircle(CAL, 'Callie', 'Work');
    const joined = await call(CAL, joinRoute.POST, { memberName: 'C', token });

    expect(joined).toMatchObject({ body: { circle: { name: 'Film club' }, joined: true }, status: 200 });
    expect((await call(CAL, circlesRoute.GET)).body.circles.map(({ name }: { name: string }) => name))
      .toEqual(['Family', 'Work', 'Film club']);
    expect(await look()).toEqual(before);
    // Every shared list starts off in a new circle.
    for (const { lists } of [second, club]) {
      expect((await call(CAL, lists)).body.lists).toEqual([{ counts: false, id: shared, name: 'Friday' }]);
    }
    // Nobody hears about the other ones.
    expect(JSON.stringify((await call(BEN, club.get)).body)).not.toMatch(/Family|Work|Callie/);
  });

  it('refuses an eleventh circle, and the link still works for others', async () => {
    const { token } = await circleOfTwo();
    for (let count = 1; count <= 10; count += 1) await startCircle(CAL, 'Cal', `Circle ${count}`);
    const refused = { body: { code: 'too_many_circles' }, status: 409 };

    expect(await call(CAL, circlesRoute.POST, { memberName: 'Cal', name: 'One more' })).toMatchObject(refused);
    expect(await call(CAL, joinRoute.POST, { memberName: 'Cal', token })).toMatchObject(refused);
    expect((await call(CAL, circlesRoute.GET)).body.circles).toHaveLength(10);
    expect((await call('account-dee', joinRoute.POST, { memberName: 'Dee', token })).status).toBe(200);
  });

  it('refuses a full circle, and a busy moment', async () => {
    const { token } = await circleOfTwo();

    for (let person = 3; person <= 20; person += 1) {
      await world.repositoryFor(`account-${person}`).joinCircle(hashWatchlistInviteToken(token), `P${person}`);
    }
    expect(await call('account-21', joinRoute.POST, { memberName: 'Dee', token }))
      .toMatchObject({ body: { code: 'circle_full' }, status: 409 });

    const repository = world.repositoryFor('account-21');
    vi.spyOn(world, 'repositoryFor').mockReturnValue({
      ...repository,
      joinAnotherCircle: async () => { throw new FriendsError('try_again', 'Try again.'); },
    });
    expect(await call('account-21', joinRoute.POST, { memberName: 'Dee', token }))
      .toMatchObject({ body: { code: 'try_again' }, status: 503 });
  });

  it('passes a refreshed session on, also with a refusal', async () => {
    mocks.resolveAuthTokensWithClient.mockResolvedValue({
      refreshedSession: { accessToken: 'new-access', refreshToken: 'new-refresh' },
      shouldClearCookies: false,
      user: { id: ANA },
    });
    mocks.createSupabaseFriendsRepository.mockReturnValue(world.repositoryFor(ANA));
    const response = await send(routesOf('x').invite, { cookie: COOKIES });

    expect(response.status).toBe(403);
    expect(response.headers.get('set-cookie')).toContain('new-access');
  });

  describe('with two circles', () => {
    let first: string;
    let second: string;
    let shared: string;

    beforeEach(async () => {
      await circleOfTwo();
      first = world.circleIdOf(ANA);
      second = await world.repositoryFor(ANA).createAnotherCircle('Family', 'Mum');
      const { body } = await call(ANA, routesOf(second).invite);
      await world.repositoryFor(BEN)
        .joinAnotherCircle(hashWatchlistInviteToken(body.inviteUrl.split('/').pop()), 'Son');
      shared = world.addSharedList('Friday', [ANA, BEN], [1]);
    });

    const look = async (circleId: string) => ({
      ...(await call(ANA, routesOf(circleId).get)).body,
      ...(await call(ANA, routesOf(circleId).lists)).body,
    });

    it('lists both, the one joined first at the top', async () => {
      const { body } = await call(ANA, circlesRoute.GET);

      expect(body.circles.map(({ id, name }: { id: string; name: string }) => [id, name]))
        .toEqual([[first, 'Film club'], [second, 'Family']]);
    });

    it.each(['first', 'second'])('changes only the %s when that is the one named', async (which) => {
      const [named, other] = which === 'first' ? [first, second] : [second, first];
      const routes = routesOf(named);
      const before = await look(other);

      expect((await call(ANA, routes.rename, { name: 'Renamed' })).body.circle).toMatchObject({ id: named, name: 'Renamed' });
      expect((await call(ANA, routes.renameMe, { name: 'Annie' })).body.circle.members[0].name).toBe('Annie');
      expect((await call(ANA, routes.choose(shared), { counts: true })).status).toBe(204);
      expect((await look(named)).lists).toEqual([{ counts: true, id: shared, name: 'Friday' }]);
      expect((await call(ANA, routes.invite)).status).toBe(201);
      // Someone in the other circle is no member of this one.
      expect(await call(ANA, routes.remove(world.memberIdOf(BEN, other))))
        .toMatchObject({ body: { code: 'member_not_found' }, status: 404 });
      expect((await call(ANA, routes.remove(world.memberIdOf(BEN, named)))).status).toBe(200);
      expect((await look(named)).circle.members).toHaveLength(1);
      expect((await call(ANA, routes.leave)).status).toBe(204);

      expect(await look(other)).toEqual(before);
      expect((await call(ANA, circlesRoute.GET)).body.circles).toHaveLength(1);
    });

    it('answers the same for somebody else’s circle, a made-up one and no id at all', async () => {
      const refused = { body: DENIED, status: 403 };

      for (const id of [first, '00000000-0000-4000-8000-00000000dead', 'nothing']) {
        const routes = routesOf(id);
        expect(await call(CAL, routes.get)).toEqual({ body: { circle: null, hasInvite: false }, status: 200 });
        expect(await call(CAL, routes.rename, { name: 'Mine' })).toEqual(refused);
        expect(await call(CAL, routes.renameMe, { name: 'Cal' })).toEqual(refused);
        expect(await call(CAL, routes.invite)).toEqual(refused);
        expect(await call(CAL, routes.remove(world.memberIdOf(BEN, first)))).toEqual(refused);
        expect(await call(CAL, routes.lists)).toEqual(refused);
        expect(await call(CAL, routes.choose(shared), { counts: true })).toEqual(refused);
        expect(await call(CAL, routes.leave)).toEqual({ body: null, status: 204 });
      }
      expect((await look(first)).circle.name).toBe('Film club');
    });

    it('tells only the person in charge of a circle about its link', async () => {
      expect((await call(ANA, routesOf(second).get)).body.hasInvite).toBe(true);
      expect((await call(BEN, routesOf(second).get)).body.hasInvite).toBe(false);
      expect(await call(BEN, routesOf(second).invite)).toEqual({ body: DENIED, status: 403 });
    });
  });
});
