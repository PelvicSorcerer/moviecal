import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

import { createFriendsWorld } from './support/mocks/friends-world';
import { createPlansWorld } from './support/mocks/plans-world';

const mocks = vi.hoisted(() => ({
  createSupabaseFriendPlansRepository: vi.fn(),
  createSupabaseFriendsRepository: vi.fn(),
  lookUpShowtimes: vi.fn(),
  resolveAuthTokensWithClient: vi.fn(),
  sendPlanNews: vi.fn(),
}));

vi.mock('next/server', async (load) => ({
  ...await load<object>(), after: (work: () => void) => work(),
}));
vi.mock('../src/lib/notifications/send-plan-news', () => ({ sendPlanNews: mocks.sendPlanNews }));
vi.mock('../src/lib/showtimes/lookup', () => ({ lookUpShowtimes: mocks.lookUpShowtimes }));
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
vi.mock('../src/lib/supabase/friend-plans', () => ({
  createSupabaseFriendPlansRepository: mocks.createSupabaseFriendPlansRepository,
}));

import * as answerRoute from '../src/app/api/friends/plans/[planId]/answer/route';
import * as goingRoute from '../src/app/api/friends/plans/[planId]/going/route';
import * as pickRoute from '../src/app/api/friends/plans/[planId]/pick/route';
import * as planRoute from '../src/app/api/friends/plans/[planId]/route';
import * as timesRoute from '../src/app/api/friends/plans/[planId]/times/route';
import * as plansRoute from '../src/app/api/friends/plans/route';

const [ANA, BEN, CAT] = ['account-ana', 'account-ben', 'account-cat'];
const PLAN = '11111111-1111-4111-8111-111111111111';
const NOT_FOUND = { body: { code: 'plan_not_found', error: 'Movie plan not found.' }, status: 404 };

type Handler = (request: NextRequest, context: { params: Promise<{ planId: string }> }) => Promise<Response>;

let friends = createFriendsWorld();
let plans = createPlansWorld(friends);
let first = '';
let second = '';

const send = (handler: Handler, headers: Record<string, string>, body?: unknown) => handler(
  new NextRequest(`https://moviecal.test/api/friends/plans/${PLAN}`, {
    body: JSON.stringify(body), headers, method: 'PUT',
  }),
  { params: Promise.resolve({ planId: PLAN }) },
);

async function call(who: string | null, handler: Handler, body?: unknown) {
  mocks.resolveAuthTokensWithClient.mockResolvedValue({
    refreshedSession: null, shouldClearCookies: false,
    user: who ? { email: `${who}@example.com`, id: who } : null,
  });
  mocks.createSupabaseFriendsRepository.mockReturnValue(friends.repositoryFor(who ?? ''));
  mocks.createSupabaseFriendPlansRepository.mockReturnValue(plans.repositoryFor(who ?? ''));
  const response = await send(handler, { cookie: 'moviecal-access-token=a; moviecal-refresh-token=r' }, body);
  const text = await response.text();
  // No answer may name an account.
  expect(text).not.toMatch(/account-|@example|userId|user_id|email/);

  return { body: text ? JSON.parse(text) : null, status: response.status };
}

const answer = (who: string, timeIds: string[], notThisTime = false) =>
  call(who, answerRoute.PUT, { notThisTime, timeIds });
const pick = (who: string, timeId: string) => call(who, pickRoute.PUT, { timeId });
const go = (who: string, timeId: string, going: boolean) => call(who, goingRoute.PUT, { going, timeId });
/** What phones were told since the last look. */
const news = () => mocks.sendPlanNews.mock.calls.splice(0).map(([{ kind, recipients }]) =>
  [kind, ...recipients.map(({ memberId }: { memberId: string }) => memberId)]);

const typed = (startsAt: string) => ({ startsAt, theaterName: 'Malco' });
const addTimes = (who: string, times: unknown[]) =>
  call(who, timesRoute.POST, { timeZone: 'America/Chicago', times });
const NEW_PLAN = '22222222-2222-4222-8222-222222222222';
const start = (who: string, change: object = {}) => call(who, plansRoute.POST, {
  id: NEW_PLAN,
  memberIds: [friends.memberIdOf(BEN)],
  timeZone: 'America/Chicago',
  times: [typed('2027-01-10T20:30')],
  tmdbId: 603,
  ...change,
});

const EVERY_ROUTE: Array<[string, Handler, unknown]> = [
  ['GET', planRoute.GET, undefined],
  ['DELETE', planRoute.DELETE, undefined],
  ['PUT answer', answerRoute.PUT, { notThisTime: true, timeIds: [] }],
  ['PUT pick', pickRoute.PUT, { timeId: PLAN }],
  ['PUT going', goingRoute.PUT, { going: true, timeId: PLAN }],
  ['POST times', timesRoute.POST, { timeZone: 'America/Chicago', times: [typed('2027-01-08T21:00')] }],
];

describe('the website’s movie plan routes', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    vi.useFakeTimers({ now: new Date('2027-01-05T18:00:00Z'), toFake: ['Date'] });
    friends = createFriendsWorld();
    plans = createPlansWorld(friends);
    await friends.repositoryFor(ANA).createCircle('Film club', 'Ana');
    await friends.repositoryFor(ANA).rotateInviteLink(friends.circleIdOf(ANA), 'hash');
    await friends.repositoryFor(BEN).joinCircle('hash', 'Ben');
    await friends.repositoryFor(CAT).joinCircle('hash', 'Cat');
    const repository = plans.repositoryFor(ANA);
    const movie = await repository.saveMovie({ rawJson: {}, releaseDate: null, title: 'The Matrix', tmdbId: 603 } as never);
    [first, second] = await repository.start({
      id: PLAN,
      memberIds: [friends.memberIdOf(BEN)],
      movieId: movie.id,
      times: ['2027-01-08T19:00', '2027-01-09T14:15'].map((startsAt) => ({
        city: null, format: null, links: null, startsAt, theaterName: 'Malco', timeZone: 'America/Chicago',
      })),
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    expect(mocks.lookUpShowtimes).not.toHaveBeenCalled();
  });

  it.each(EVERY_ROUTE)('%s needs the session cookies, and takes no bearer token', async (_name, handler, body) => {
    expect((await call(null, handler, body)).status).toBe(401);
    mocks.resolveAuthTokensWithClient.mockImplementation(async (_client, tokens) => ({
      refreshedSession: null, shouldClearCookies: false, user: tokens ? { id: ANA } : null,
    }));
    expect((await send(handler, { authorization: 'Bearer valid-token' }, body)).status).toBe(401);
    expect(mocks.createSupabaseFriendPlansRepository).not.toHaveBeenCalled();
  });

  it.each([
    ['GET plans', plansRoute.GET],
    ['POST plans', plansRoute.POST],
  ])('%s needs the session cookies too', async (_name, handler) => {
    expect((await call(null, handler, {})).status).toBe(401);
    expect(mocks.createSupabaseFriendPlansRepository).not.toHaveBeenCalled();
  });

  it('starts one plan however often it is asked to, and tells phones once', async () => {
    const started = await start(ANA);
    expect(started).toMatchObject({
      body: { plan: { canManage: true, id: NEW_PLAN, times: [{ startsAt: '2027-01-10T20:30', theaterName: 'Malco' }] } },
      status: 201,
    });
    expect((await start(ANA)).body).toEqual(started.body);
    expect(news()).toEqual([['started', friends.memberIdOf(BEN)]]);

    const idsFor = async (who: string) =>
      (await call(who, plansRoute.GET)).body.plans.map(({ id }: { id: string }) => id);
    expect(await idsFor(BEN)).toEqual([PLAN, NEW_PLAN]);
    expect(await idsFor(CAT)).toEqual([]);
  });

  it('refuses a plan with a past time, with nobody, or with a stranger, and tells no phone', async () => {
    expect((await start(ANA, { times: [typed('2027-01-05T11:59')] })).body.code).toBe('time_past');
    expect((await start(ANA, { memberIds: [] })).body.code).toBe('invalid_input');
    expect((await start(ANA, { memberIds: [PLAN] })).body.code).toBe('member_not_found');
    await friends.repositoryFor(CAT).leaveCircle(friends.circleIdOf(CAT));
    expect(await start(CAT)).toMatchObject({ body: { code: 'access_denied' }, status: 403 });
    expect(news()).toEqual([]);
  });

  it('lets anyone in the plan add times, also after a pick, up to 50', async () => {
    await pick(ANA, first);
    news();
    expect((await addTimes(BEN, [typed('2027-01-08T19:00'), typed('2027-01-10T20:30')])).body.plan.times).toHaveLength(3);
    expect((await addTimes(BEN, [typed('2027-01-05T11:59')])).body.code).toBe('time_past');
    const many = Array.from({ length: 48 }, (_, index) => typed(`2027-02-01T10:${String(index).padStart(2, '0')}`));
    expect((await addTimes(BEN, many)).body.code).toBe('too_many_times');
    vi.setSystemTime(new Date('2027-01-20T18:00:00Z'));
    expect((await addTimes(BEN, [typed('2027-03-01T10:00')])).body.code).toBe('plan_over');
    expect(news()).toEqual([]);
  });

  it.each(EVERY_ROUTE)('%s says nothing about a plan to someone who wasn’t asked', async (_name, handler, body) => {
    expect(await call(CAT, handler, body)).toEqual(NOT_FOUND);
    expect(news()).toEqual([]);
  });

  it('answers, picks, drops out, changes and cancels, and tells phones as the app does', async () => {
    const [ana, ben] = [friends.memberIdOf(ANA), friends.memberIdOf(BEN)];

    expect((await answer(BEN, [first])).body.plan.times[0].markedBy).toEqual([ben]);
    expect(news()).toEqual([['answered', ana]]);
    expect((await answer(BEN, [], true)).body.plan.people[1].answer).toBe('not_this_time');
    await answer(BEN, [second]);
    expect(news()).toEqual([]);

    expect((await pick(ANA, second)).body.plan.people[1].going).toBe(true);
    expect(news()).toEqual([['picked', ben]]);
    expect((await go(BEN, second, false)).body.plan.people[1].going).toBe(false);
    expect((await go(BEN, second, true)).body.plan.people[1].going).toBe(true);
    expect(news()).toEqual([]);
    await pick(ANA, first);
    expect(news()).toEqual([['changed', ben]]);

    expect((await call(ANA, planRoute.DELETE)).status).toBe(204);
    expect(news()).toEqual([['cancelled', ben]]);
    expect(await call(BEN, planRoute.GET)).toEqual(NOT_FOUND);
  });

  it('refuses what someone may not do, or what changed in the meantime', async () => {
    const refused = { body: { code: 'access_denied' }, status: 403 };
    expect(await pick(BEN, first)).toMatchObject(refused);
    expect(await call(BEN, planRoute.DELETE)).toMatchObject(refused);
    expect((await answer(BEN, [first], true)).body.code).toBe('invalid_input');
    expect((await pick(ANA, PLAN)).body.code).toBe('time_not_found');

    await pick(ANA, first);
    news();
    expect((await answer(BEN, [first])).body.code).toBe('time_picked');
    expect((await go(BEN, second, true)).body.code).toBe('picked_time_changed');
    vi.setSystemTime(new Date('2027-01-09T01:01:00Z'));
    expect((await go(BEN, first, true)).body.code).toBe('time_past');
    vi.setSystemTime(new Date('2027-01-11T18:00:00Z'));
    expect((await pick(ANA, second)).body.code).toBe('plan_over');
    expect(news()).toEqual([]);
  });

  it('lets the person in charge run it once its starter is gone', async () => {
    await friends.repositoryFor(ANA).leaveCircle(friends.circleIdOf(ANA));
    expect((await call(BEN, planRoute.GET)).body.plan.canManage).toBe(true);
    expect((await pick(BEN, first)).status).toBe(200);
  });
});
