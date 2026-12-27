import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createFriendsWorld } from './support/mocks/friends-world';
import { createPlansWorld } from './support/mocks/plans-world';

const mocks = vi.hoisted(() => ({
  createSupabaseFriendPlansRepository: vi.fn(),
  createSupabaseFriendsRepository: vi.fn(),
  findAmcShowtimes: vi.fn(),
  findApiCinemaShowtimes: vi.fn(),
  getMovieDetails: vi.fn(),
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
vi.mock('../src/lib/supabase/friend-plans', () => ({
  createSupabaseFriendPlansRepository: mocks.createSupabaseFriendPlansRepository,
}));
vi.mock('../src/lib/tmdb/client', async (load) => ({
  ...await load<object>(), getMovieDetails: mocks.getMovieDetails,
}));
vi.mock('../src/lib/showtimes/amc', async (load) => ({
  ...await load<object>(), findAmcShowtimes: mocks.findAmcShowtimes,
}));
vi.mock('../src/lib/showtimes/api-cinema', async (load) => ({
  ...await load<object>(), findApiCinemaShowtimes: mocks.findApiCinemaShowtimes,
}));

import * as plansRoute from '../src/app/api/v1/friends/plans/route';
import * as planRoute from '../src/app/api/v1/friends/plans/[planId]/route';
import type { PlanView } from '../src/lib/friends/plan-types';
import { TMDbRequestError } from '../src/lib/tmdb/client';

const ANA = 'account-ana';
const BEN = 'account-ben';
const CAT = 'account-cat';
const DAN = 'account-dan';
const PLAN = '11111111-1111-4111-8111-111111111111';
const TIME_ZONE = 'America/Chicago';
const NOT_FOUND = { body: { code: 'plan_not_found', error: 'Movie plan not found.' }, status: 404 };

const friday = { startsAt: '2027-01-08T19:00', theaterName: 'Malco Grill' };
const saturday = { startsAt: '2027-01-09T00:15', theaterName: 'Malco Grill' };

let friends = createFriendsWorld();
let plans = createPlansWorld(friends);
let answers: string[] = [];

type Handler = (request: Request, context: { params: Promise<{ planId: string }> }) =>
  Promise<Response>;

async function call(who: string | null, handler: Handler, body?: unknown, planId = PLAN) {
  mocks.resolveAuthTokensWithClient.mockResolvedValue({
    user: who ? { email: `${who}@example.com`, id: who } : null,
  });
  mocks.createSupabaseFriendsRepository.mockReturnValue(friends.repositoryFor(who ?? ''));
  mocks.createSupabaseFriendPlansRepository.mockReturnValue(plans.repositoryFor(who ?? ''));
  const response = await handler(new Request('https://moviecal.test/api/v1/friends/plans', {
    body: JSON.stringify(body), headers: { authorization: 'Bearer valid-token' }, method: 'POST',
  }), { params: Promise.resolve({ planId }) });
  const text = await response.text();
  answers.push(text);

  return { body: text ? JSON.parse(text) : null, status: response.status };
}

const idOf = (who: string) => friends.memberIdOf(who);
const start = (who: string, change: object = {}) => call(who, plansRoute.POST, {
  id: PLAN, memberIds: [idOf(BEN)], timeZone: TIME_ZONE, times: [friday, saturday], tmdbId: 603,
  ...change,
});
const planOf = async (who: string): Promise<PlanView> => (await call(who, planRoute.GET)).body.plan;
const listOf = async (who: string) => (await call(who, plansRoute.GET)).body.plans;
/** What other endpoints will do to the stored plan. */
const stored = () => plans.plans.get(PLAN)!;

const expectNoSearch = () => {
  expect(mocks.findAmcShowtimes).not.toHaveBeenCalled();
  expect(mocks.findApiCinemaShowtimes).not.toHaveBeenCalled();
};

describe('v1 movie plan routes', () => {
  const consoleSpies = (['error', 'warn', 'info', 'log'] as const)
    .map((method) => vi.spyOn(console, method));

  beforeEach(async () => {
    vi.clearAllMocks();
    vi.useFakeTimers({ now: new Date('2027-01-05T18:00:00Z'), toFake: ['Date'] });
    vi.stubEnv('AMC_API_KEY', 'amc-key-for-tests');
    vi.stubEnv('API_CINEMA_KEY', 'cinema-key-for-tests');
    mocks.getMovieDetails.mockResolvedValue({
      rawJson: {}, releaseDate: '2027-01-01', title: 'The Matrix', tmdbId: 603,
    });
    answers = [];
    friends = createFriendsWorld();
    plans = createPlansWorld(friends);
    await friends.repositoryFor(ANA).createCircle('Film club', 'Ana');
    await friends.repositoryFor(ANA).rotateInviteLink('hash');
    for (const [who, name] of [[BEN, 'Ben'], [CAT, 'Cat']]) {
      await friends.repositoryFor(who).joinCircle('hash', name);
    }
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    expect(answers.join('\n')).not.toMatch(/account-|@example|userId|user_id|email/);
    for (const spy of consoleSpies) expect(spy).not.toHaveBeenCalled();
  });

  it.each([
    ['GET plans', plansRoute.GET, undefined] as const,
    ['POST plans', plansRoute.POST, {}] as const,
    ['GET plan', planRoute.GET, undefined] as const,
  ])('%s answers 401 before anything is read', async (_name, handler, body) => {
    expect(await call(null, handler, body)).toEqual({ body: { error: 'Unauthorized.' }, status: 401 });
    expect(mocks.createSupabaseFriendPlansRepository).not.toHaveBeenCalled();
  });

  it('starts a plan from typed-in times and shows it to those in it', async () => {
    const started = await start(ANA, { memberIds: [idOf(BEN).toUpperCase(), idOf(ANA)] });

    expect(started.status).toBe(201);
    expect(started.body.plan).toEqual({
      canManage: true,
      credits: [],
      id: PLAN,
      isOver: false,
      movie: {
        id: 1603, overview: null, posterPath: null, releaseDate: '2027-01-01',
        title: 'The Matrix', tmdbId: 603,
      },
      people: [
        { answer: 'none', going: null, id: idOf(ANA), isYou: true, name: 'Ana' },
        { answer: 'none', going: null, id: idOf(BEN), isYou: false, name: 'Ben' },
      ],
      pickedTimeId: null,
      startedBy: idOf(ANA),
      times: [friday, saturday].map((time) => ({
        ...time, bookingUrl: null, city: null, format: null, id: expect.any(String),
        isPast: false, markedBy: [], ticketsUrl: null, timeZone: TIME_ZONE,
      })),
    });
    expect(await planOf(BEN)).toMatchObject({ canManage: false, people: [{ isYou: false }, { isYou: true }] });
    expect(await listOf(BEN)).toEqual([await planOf(BEN)]);
    expect(await listOf(CAT)).toEqual([]);
    expect(await listOf(DAN)).toEqual([]);
    expectNoSearch();
  });

  it('makes one plan when the same request comes twice', async () => {
    const first = await start(ANA, { times: [saturday, friday] });
    const again = await start(ANA, { id: PLAN.toUpperCase(), times: [saturday, friday] });

    expect(again).toEqual(first);
    expect(await listOf(ANA)).toHaveLength(1);
    expect((await start(BEN, { memberIds: [idOf(ANA)] })).body.code).toBe('access_denied');
  });

  it('refuses a bad start', async () => {
    for (const [change, code] of [
      [{ id: 'x' }, 'invalid_input'],
      [{ tmdbId: '603' }, 'invalid_input'],
      [{ tmdbId: 0 }, 'invalid_input'],
      [{ timeZone: 'Mars/Base' }, 'invalid_input'],
      [{ times: [] }, 'invalid_input'],
      [{ memberIds: 'x' }, 'invalid_input'],
      [{ memberIds: [] }, 'invalid_input'],
      [{ memberIds: [idOf(ANA)] }, 'invalid_input'],
      [{ memberIds: ['nobody'] }, 'member_not_found'],
      [{ memberIds: [idOf(BEN), PLAN] }, 'member_not_found'],
    ] as const) {
      expect((await start(ANA, change)).body.code).toBe(code);
    }
    expect((await start(DAN)).body)
      .toEqual({ code: 'access_denied', error: 'Friends circle access denied.' });
    expect(await listOf(ANA)).toEqual([]);
    expectNoSearch();
  });

  it('says when the movie is unknown or can’t be looked up', async () => {
    mocks.getMovieDetails.mockRejectedValueOnce(new TMDbRequestError('Movie not found.', 404));
    expect(await start(ANA)).toMatchObject({ body: { code: 'movie_not_found' }, status: 404 });
    mocks.getMovieDetails.mockRejectedValueOnce(new Error('secret'));
    expect(await start(ANA)).toMatchObject({ body: { code: 'movie_unavailable' }, status: 503 });
  });

  it('gives everyone outside the plan the answer for a plan that does not exist', async () => {
    await start(ANA);

    expect(await call(CAT, planRoute.GET)).toEqual(NOT_FOUND);
    expect(await call(DAN, planRoute.GET)).toEqual(NOT_FOUND);
    expect(await call(ANA, planRoute.GET, undefined, PLAN.replaceAll('1', '2'))).toEqual(NOT_FOUND);
    expect(await call(ANA, planRoute.GET, undefined, 'x')).toEqual(NOT_FOUND);
  });

  it('drops a link the app sends, and passes on a stored one with its credit', async () => {
    const links = { bookingUrl: 'https://evil.test', source: 'api-cinema', ticketsUrl: 'https://evil.test' };
    const { body } = await start(ANA, { times: [{ ...friday, ...links }] });
    expect(body.plan).toMatchObject({
      credits: [], times: [{ bookingUrl: null, ticketsUrl: null }],
    });

    const ticketsUrl = 'https://go.api-cinema.com/c/x';
    Object.assign(stored().times[0], { source: 'api-cinema', ticketsUrl });
    expect(await planOf(BEN)).toMatchObject({
      credits: [{ name: 'API Cinéma', url: 'https://api-cinema.com' }], times: [{ ticketsUrl }],
    });
  });

  it('shows each person’s marks, and who is going once a time is picked', async () => {
    const { body } = await start(ANA);
    const [first, second] = body.plan.times.map(({ id }: { id: string }) => id);
    Object.assign(stored().people[1], { answer: 'times', going: true, markedTimeIds: [second] });
    stored().pickedTimeId = second;

    expect(await planOf(ANA)).toMatchObject({
      people: [{ answer: 'none', going: null }, { answer: 'times', going: true }],
      pickedTimeId: second,
      times: [{ id: first, markedBy: [] }, { id: second, markedBy: [idOf(BEN)] }],
    });
  });

  it('passes a plan on to the person in charge when its starter leaves', async () => {
    await start(BEN, { memberIds: [idOf(CAT)] });
    expect(await call(ANA, planRoute.GET)).toEqual(NOT_FOUND);

    await friends.repositoryFor(BEN).leaveCircle();
    expect(await planOf(ANA))
      .toMatchObject({ canManage: true, people: [{ name: 'Cat' }], startedBy: null });
    expect(await planOf(CAT)).toMatchObject({ canManage: false });
  });

  it('refuses past times and drops the plan the day after', async () => {
    const { body } = await start(ANA);

    // 19:01 on Friday at the theater.
    vi.setSystemTime(new Date('2027-01-09T01:01:00Z'));
    expect((await planOf(ANA)).times.map(({ isPast }) => isPast)).toEqual([true, false]);
    expect((await start(ANA, { id: PLAN.replaceAll('1', '3') })).body.code).toBe('time_past');

    // 00:20 on Saturday: the last time has started, and the plan stays until the day ends.
    vi.setSystemTime(new Date('2027-01-09T06:20:00Z'));
    expect(await listOf(ANA)).toHaveLength(1);
    // With Friday picked it is over already.
    stored().pickedTimeId = body.plan.times[0].id;
    expect(await listOf(ANA)).toEqual([]);
    stored().pickedTimeId = null;

    vi.setSystemTime(new Date('2027-01-10T06:00:00Z'));
    expect(await listOf(ANA)).toEqual([]);
    expect(await planOf(ANA)).toMatchObject({ isOver: true });
  });

  it('lists the plan that comes up first at the top', async () => {
    const [LATER, SOONER] = ['2', '3'].map((digit) => PLAN.replaceAll('1', digit));
    await start(ANA, { id: LATER, times: [{ ...friday, startsAt: '2027-02-01T19:00' }] });
    await start(ANA, { id: SOONER });

    expect((await listOf(ANA)).map(({ id }: PlanView) => id)).toEqual([SOONER, LATER]);
  });
});
