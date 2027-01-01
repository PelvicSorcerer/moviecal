import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createFriendsWorld } from './support/mocks/friends-world';
import { createPlansWorld } from './support/mocks/plans-world';

const mocks = vi.hoisted(() => ({
  after: vi.fn(),
  createSupabaseFriendPlansRepository: vi.fn(),
  createSupabaseFriendsRepository: vi.fn(),
  findAmcShowtimes: vi.fn(),
  findApiCinemaShowtimes: vi.fn(),
  getMovieDetails: vi.fn(),
  resolveAuthTokensWithClient: vi.fn(),
  sendPlanNews: vi.fn(),
}));

vi.mock('next/server', async (load) => ({ ...await load<object>(), after: mocks.after }));
vi.mock('../src/lib/notifications/send-plan-news', () => ({ sendPlanNews: mocks.sendPlanNews }));

vi.mock('../src/lib/auth/identity', () => ({
  resolveAuthTokensWithClient: mocks.resolveAuthTokensWithClient,
}));
vi.mock('../src/lib/supabase/server', () => ({
  createServerSupabaseClient: vi.fn(),
  createServerSupabaseServiceRoleClient: vi.fn(),
}));
vi.mock('../src/lib/supabase/theater-checks', () => ({ readTheaterCheck: async () => null }));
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
import * as answerRoute from '../src/app/api/v1/friends/plans/[planId]/answer/route';
import * as goingRoute from '../src/app/api/v1/friends/plans/[planId]/going/route';
import * as pickRoute from '../src/app/api/v1/friends/plans/[planId]/pick/route';
import * as timesRoute from '../src/app/api/v1/friends/plans/[planId]/times/route';
import { planNewsText } from '../src/lib/friends/plan-news';
import type { PlanView } from '../src/lib/friends/plan-types';
import { TMDbRequestError } from '../src/lib/tmdb/client';

const ANA = 'account-ana';
const BEN = 'account-ben';
const CAT = 'account-cat';
const DAN = 'account-dan';
const PLAN = '11111111-1111-4111-8111-111111111111';
const TIME_ZONE = 'America/Chicago';
const NOT_FOUND = { body: { code: 'plan_not_found', error: 'Movie plan not found.' }, status: 404 };
const CREDIT = { name: 'API Cinéma', url: 'https://api-cinema.com' };

const friday = { startsAt: '2027-01-08T19:00', theaterName: 'Malco Grill' };
const saturday = { startsAt: '2027-01-09T00:15', theaterName: 'Malco Grill' };
const search = { date: '2027-01-08', zip: '38103' };
const amcShowing = { ...friday, showing: { ...search, id: 'amc-2', source: 'amc' } };
const cinemaShowing = { ...friday, showing: { ...search, id: 'api-cinema-2', source: 'api-cinema' } };

const theater = (source: string, links: { bookingUrl: string | null; ticketsUrl?: string }) => ({
  city: 'Memphis', distanceMiles: 3, id: `${source}-1`, name: `${source} Palace`,
  ticketsUrl: links.ticketsUrl,
  showings: [{
    auditorium: source === 'amc' ? null : 'Auditorium 11',
    bookingUrl: links.bookingUrl, format: 'IMAX', id: `${source}-2`, soldOut: false,
    startsAt: '2027-01-08T19:05',
  }],
});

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
const answer = (who: string, timeIds: string[], notThisTime = false) =>
  call(who, answerRoute.PUT, { notThisTime, timeIds });
const pick = (who: string, timeId: string) => call(who, pickRoute.PUT, { timeId });
const go = (who: string, timeId: string, going: boolean) =>
  call(who, goingRoute.PUT, { going, timeId });
const goingOf = ({ people }: PlanView) => people.map(({ going, name }) => [name, going]);

const expectNoSearch = () => {
  expect(mocks.findAmcShowtimes).not.toHaveBeenCalled();
  expect(mocks.findApiCinemaShowtimes).not.toHaveBeenCalled();
};

const ON_A_PLAN: Array<[string, Handler, unknown]> = [
  ['GET plan', planRoute.GET, undefined],
  ['DELETE plan', planRoute.DELETE, undefined],
  ['POST times', timesRoute.POST, { timeZone: TIME_ZONE, times: [amcShowing] }],
  ['PUT answer', answerRoute.PUT, { notThisTime: true, timeIds: [] }],
  ['PUT pick', pickRoute.PUT, { timeId: PLAN }],
  ['PUT going', goingRoute.PUT, { going: true, timeId: PLAN }],
];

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
    mocks.findAmcShowtimes.mockResolvedValue({
      status: 'ok', theaters: [theater('amc', { bookingUrl: 'https://www.amctheatres.com/x' })],
    });
    mocks.findApiCinemaShowtimes.mockResolvedValue({
      status: 'ok', theaters: [],
      nearestFarther: theater('api-cinema', {
        bookingUrl: null, ticketsUrl: 'https://go.api-cinema.com/c/x',
      }),
    });
    answers = [];
    friends = createFriendsWorld();
    plans = createPlansWorld(friends);
    await friends.repositoryFor(ANA).createCircle('Film club', 'Ana');
    await friends.repositoryFor(ANA).rotateInviteLink(friends.circleIdOf(ANA), 'hash');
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
    ...ON_A_PLAN,
  ])('%s answers 401 before anything is read', async (_name, handler, body) => {
    expect(await call(null, handler, body)).toEqual({ body: { error: 'Unauthorized.' }, status: 401 });
    expect(mocks.createSupabaseFriendPlansRepository).not.toHaveBeenCalled();
  });

  it('starts a plan from typed-in times and shows it to those in it', async () => {
    const started = await start(ANA, { memberIds: [idOf(BEN).toUpperCase(), idOf(ANA)] });

    expect(started.status).toBe(201);
    expect(started.body.plan).toEqual({
      canManage: true,
      circle: { id: friends.circleIdOf(ANA), name: 'Film club' },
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
        ...time, auditorium: null, bookingUrl: null, city: null, format: null, id: expect.any(String),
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
    const first = await start(ANA, { times: [amcShowing, friday] });
    const again = await start(ANA, { id: PLAN.toUpperCase(), times: [amcShowing, friday] });

    expect(again).toEqual(first);
    expect(await listOf(ANA)).toHaveLength(1);
    expect((await start(BEN, { memberIds: [idOf(ANA)] })).body.code).toBe('access_denied');
  });

  it('refuses a bad start before searching for showtimes', async () => {
    const times = [amcShowing];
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
      expect((await start(ANA, { times, ...change })).body.code).toBe(code);
    }
    expect((await start(DAN, { times })).body)
      .toEqual({ code: 'access_denied', error: 'Friends circle access denied.' });
    expect(await listOf(ANA)).toEqual([]);
    expectNoSearch();
  });

  it('says when the movie is unknown or can’t be looked up', async () => {
    mocks.getMovieDetails.mockRejectedValueOnce(new TMDbRequestError('Movie not found.', 404));
    expect(await start(ANA)).toMatchObject({ body: { code: 'movie_not_found' }, status: 404 });
    mocks.getMovieDetails.mockRejectedValueOnce(new Error('secret'));
    expect(await start(ANA)).toMatchObject({ body: { code: 'movie_unavailable' }, status: 503 });
    mocks.getMovieDetails.mockRejectedValueOnce(new TMDbRequestError('Limited.', 503, 'rate_limited'));
    expect(await start(ANA)).toMatchObject({ body: { code: 'rate_limited' }, status: 503 });
  });

  it('gives everyone outside the plan the answer for a plan that does not exist', async () => {
    await start(ANA);

    for (const [, handler, body] of ON_A_PLAN) {
      expect(await call(CAT, handler, body)).toEqual(NOT_FOUND);
      expect(await call(DAN, handler, body)).toEqual(NOT_FOUND);
      expect(await call(ANA, handler, body, PLAN.replaceAll('1', '2'))).toEqual(NOT_FOUND);
      expect(await call(ANA, handler, body, 'x')).toEqual(NOT_FOUND);
    }
    expect(await planOf(ANA)).toMatchObject({ pickedTimeId: null, times: [{}, {}] });
    expectNoSearch();
  });

  it('copies a chosen showing from its own lookup, with links and the credit', async () => {
    const forged = { auditorium: 'Fake 1', bookingUrl: 'https://evil.test', ticketsUrl: 'https://evil.test', source: 'amc' };
    const { body } = await start(ANA, {
      times: [
        { ...amcShowing, ...forged, city: 'Elsewhere', format: 'Fake', theaterName: 'Fake' },
        { ...cinemaShowing, ...forged, bookingUrl: undefined },
      ],
    });

    expect(body.plan.credits).toEqual([CREDIT]);
    expect(body.plan.times).toMatchObject([
      {
        auditorium: null, bookingUrl: 'https://www.amctheatres.com/x', city: 'Memphis', format: 'IMAX',
        startsAt: '2027-01-08T19:05', theaterName: 'amc Palace', ticketsUrl: null,
      },
      {
        auditorium: 'Auditorium 11', bookingUrl: null, theaterName: 'api-cinema Palace',
        ticketsUrl: 'https://go.api-cinema.com/c/x',
      },
    ]);
    // Everyone in the plan reads the same.
    expect((await planOf(BEN)).times).toEqual(body.plan.times);
    expect(answers.join()).not.toMatch(/evil|Fake|38103/);
    // The same question as the picker's, so its cached answer is used, and asked once.
    expect(mocks.findAmcShowtimes.mock.calls).toEqual([[{
      ...search, movie: { imdbId: undefined, releaseDate: '2027-01-01', title: 'The Matrix', tmdbId: 603 },
      titleLacksId: false,
    }]]);
  });

  it('gives no auditorium when it can’t be sure, or when its name is too long to keep', async () => {
    const palace = theater('api-cinema', { bookingUrl: null, ticketsUrl: 'https://go.api-cinema.com/c/x' });
    const at = (id: string, auditorium: string, startsAt = '2027-01-08T19:05') =>
      ({ ...palace.showings[0], auditorium, id, startsAt });
    mocks.findApiCinemaShowtimes.mockResolvedValue({
      status: 'ok',
      theaters: [{
        ...palace,
        showings: [
          at('a', 'Auditorium 1'), at('b', 'Auditorium 2'),
          at('c', 'x'.repeat(41), '2027-01-08T20:00'), at('d', 'x'.repeat(40), '2027-01-08T21:00'),
        ],
      }],
    });
    const choose = (id: string) => ({ ...friday, showing: { ...search, id, source: 'api-cinema' } });
    // The same theater, time and format is one time, here in two auditoriums.
    const { body } = await start(ANA, { times: ['a', 'b', 'a', 'c', 'd'].map(choose) });

    expect(body.plan.times.map(({ auditorium }: { auditorium: string | null }) => auditorium))
      .toEqual([null, null, 'x'.repeat(40)]);
    expect(body.plan.times[0].ticketsUrl).toBe('https://go.api-cinema.com/c/x');
  });

  it('saves a showing it can’t confirm without a link, auditorium or credit', async () => {
    const links = { auditorium: 'Fake 1', bookingUrl: 'https://evil.test', ticketsUrl: 'https://evil.test' };
    const unconfirmed = [
      { ...cinemaShowing, ...links, showing: { ...cinemaShowing.showing, id: 'made-up' } },
      { ...saturday, ...links, showing: { ...cinemaShowing.showing, source: 'amc' } },
    ];
    const { body } = await start(ANA, { times: unconfirmed });

    expect(body.plan.credits).toEqual([]);
    expect(body.plan.times).toMatchObject([
      { ...friday, auditorium: null, bookingUrl: null, ticketsUrl: null },
      { ...saturday, auditorium: null, bookingUrl: null, ticketsUrl: null },
    ]);
  });

  it('ignores an auditorium sent with a typed-in time', async () => {
    const forged = { ...friday, auditorium: 'Fake 1' };
    await start(ANA, { times: [forged] });
    await call(BEN, timesRoute.POST, { timeZone: TIME_ZONE, times: [{ ...saturday, auditorium: 'Fake 1' }] });
    expect((await planOf(ANA)).times.map(({ auditorium }) => auditorium)).toEqual([null, null]);
  });

  it('works with the limit used up and with no source set up', async () => {
    mocks.findAmcShowtimes.mockResolvedValue({ status: 'unknown-area', theaters: [] });
    mocks.findApiCinemaShowtimes.mockResolvedValue({ status: 'limit-reached', theaters: [] });
    const { body, status } = await start(ANA, { times: [cinemaShowing, saturday] });
    expect(status).toBe(201);
    expect(body.plan.times).toMatchObject([friday, saturday]);

    vi.stubEnv('AMC_API_KEY', '');
    vi.stubEnv('API_CINEMA_KEY', '');
    const later = { ...cinemaShowing, startsAt: '2027-01-10T19:00' };
    const added = await call(BEN, timesRoute.POST, { timeZone: TIME_ZONE, times: [later] });
    expect(added.status).toBe(200);
    const last = added.body.plan.times[2];
    expect(last).toMatchObject({ bookingUrl: null, startsAt: '2027-01-10T19:00' });
    expect((await answer(BEN, [last.id])).status).toBe(200);
    expect((await pick(ANA, last.id)).status).toBe(200);
  });

  it('never searches for showtimes when opening, answering, picking or cancelling', async () => {
    const { body } = await start(ANA, { times: [amcShowing] });
    const [{ id }] = body.plan.times;
    vi.clearAllMocks();

    await listOf(BEN);
    await planOf(BEN);
    expect((await answer(BEN, [id])).status).toBe(200);
    expect((await pick(ANA, id)).status).toBe(200);
    expect((await go(BEN, id, false)).status).toBe(200);
    expect((await call(ANA, planRoute.DELETE)).status).toBe(204);
    expectNoSearch();
    expect(mocks.getMovieDetails).not.toHaveBeenCalled();
  });

  it('replaces an answer, and takes it back', async () => {
    const { body } = await start(ANA);
    const [first, second] = body.plan.times.map(({ id }: { id: string }) => id);
    const mine = ({ body: { plan } }: { body: { plan: PlanView } }) =>
      [plan.people[1].answer, plan.times.map(({ markedBy }) => markedBy.length)];

    expect(mine(await answer(BEN, [first.toUpperCase(), second, second]))).toEqual(['times', [1, 1]]);
    expect(mine(await answer(BEN, [second]))).toEqual(['times', [0, 1]]);
    expect(mine(await answer(BEN, [], true))).toEqual(['not_this_time', [0, 0]]);
    expect(mine(await answer(BEN, []))).toEqual(['none', [0, 0]]);

    expect((await answer(BEN, [first], true)).body.code).toBe('invalid_input');
    expect((await call(BEN, answerRoute.PUT, { timeIds: [first] })).body.code).toBe('invalid_input');
    expect((await answer(BEN, [first, PLAN])).body.code).toBe('time_not_found');
    expect((await answer(BEN, ['x'])).body.code).toBe('time_not_found');
  });

  it('picks, drops out, joins, changes and cancels for the right person', async () => {
    const { body } = await start(ANA, { memberIds: [idOf(BEN), idOf(CAT)] });
    const [first, second] = body.plan.times.map(({ id }: { id: string }) => id);
    await answer(ANA, [first, second]);
    await answer(BEN, [first]);
    await answer(CAT, [second]);

    expect(await pick(BEN, first)).toMatchObject({ body: { code: 'access_denied' }, status: 403 });
    expect((await call(BEN, planRoute.DELETE)).body.code).toBe('access_denied');
    expect((await pick(ANA, PLAN)).body.code).toBe('time_not_found');
    expect((await go(BEN, first, true)).body.code).toBe('picked_time_changed');

    const picked = (await pick(ANA, first)).body.plan;
    expect(picked.pickedTimeId).toBe(first);
    expect(goingOf(picked)).toEqual([['Ana', true], ['Ben', true], ['Cat', false]]);
    expect(await answer(CAT, [first])).toMatchObject({ body: { code: 'time_picked' }, status: 409 });

    await go(BEN, first, false);
    await go(CAT, first, true);
    expect(goingOf((await pick(ANA, first)).body.plan))
      .toEqual([['Ana', true], ['Ben', false], ['Cat', true]]);

    expect(goingOf((await pick(ANA, second)).body.plan))
      .toEqual([['Ana', true], ['Ben', false], ['Cat', true]]);
    expect((await go(BEN, first, true)).body.code).toBe('picked_time_changed');
    expect((await call(BEN, goingRoute.PUT, { timeId: second })).body.code).toBe('invalid_input');

    expect((await call(ANA, planRoute.DELETE)).status).toBe(204);
    expect(await call(BEN, planRoute.GET)).toEqual(NOT_FOUND);
    expect(await call(ANA, planRoute.DELETE)).toEqual(NOT_FOUND);
  });

  it('passes a plan on to the person in charge when its starter leaves', async () => {
    const { body } = await start(BEN, { memberIds: [idOf(CAT)] });
    const [{ id }] = body.plan.times;
    await answer(BEN, [id]);
    expect(await call(ANA, planRoute.GET)).toEqual(NOT_FOUND);

    await friends.repositoryFor(BEN).leaveCircle(friends.circleIdOf(BEN));
    expect(await planOf(ANA)).toMatchObject({
      canManage: true, people: [{ name: 'Cat' }], startedBy: null, times: [{ markedBy: [] }, {}],
    });
    expect((await answer(ANA, [id])).body.code).toBe('access_denied');
    expect((await pick(ANA, id)).status).toBe(200);
    expect((await go(ANA, id, true)).body.code).toBe('access_denied');
    expect((await pick(CAT, id)).body.code).toBe('access_denied');
  });

  it('closes times once they pass and drops the plan the day after', async () => {
    const { body } = await start(ANA);
    const [first, second] = body.plan.times.map(({ id }: { id: string }) => id);
    await answer(BEN, [first]);

    // 19:01 on Friday at the theater.
    vi.setSystemTime(new Date('2027-01-09T01:01:00Z'));
    expect((await planOf(ANA)).times.map(({ isPast }) => isPast)).toEqual([true, false]);
    expect((await answer(ANA, [first])).body.code).toBe('time_past');
    expect((await pick(ANA, first)).body.code).toBe('time_past');
    expect((await start(ANA, { id: PLAN.replaceAll('1', '3') })).body.code).toBe('time_past');
    expect((await call(BEN, timesRoute.POST, { timeZone: TIME_ZONE, times: [friday] })).body.code)
      .toBe('time_past');
    // Ben marked it in time, so it doesn't get in the way of marking another.
    expect((await answer(BEN, [first, second])).status).toBe(200);
    expect((await pick(ANA, second)).status).toBe(200);

    // 00:20 on Saturday: it has started, and the plan stays until the day ends.
    vi.setSystemTime(new Date('2027-01-09T06:20:00Z'));
    expect((await go(ANA, second, true)).body.code).toBe('time_past');
    expect((await go(BEN, second, false)).status).toBe(200);
    expect(await listOf(ANA)).toHaveLength(1);

    vi.setSystemTime(new Date('2027-01-10T06:00:00Z'));
    expect(await listOf(ANA)).toEqual([]);
    expect(await planOf(ANA)).toMatchObject({ isOver: true, pickedTimeId: second });
    for (const attempt of [
      await answer(BEN, []), await pick(ANA, first), await go(BEN, second, true),
      await call(BEN, timesRoute.POST, { timeZone: TIME_ZONE, times: [amcShowing] }),
    ]) {
      expect(attempt).toMatchObject({ body: { code: 'plan_over' }, status: 409 });
    }
    expectNoSearch();
    expect((await call(ANA, planRoute.DELETE)).status).toBe(204);
  });

  /** What is sent after the answers so far, as who hears what. Nothing is sent before that. */
  async function newsSent(circle = [ANA, BEN, CAT]) {
    expect(mocks.sendPlanNews).not.toHaveBeenCalled();
    for (const [send] of mocks.after.mock.calls.splice(0)) await send();

    return mocks.sendPlanNews.mock.calls.splice(0).map(([{ kind, recipients }]) => [
      kind, ...recipients.map(({ isGoing, memberId }: { isGoing: boolean; memberId: string }) =>
        `${circle.find((who) => idOf(who) === memberId)?.slice(8)}${isGoing ? ' going' : ''}`),
    ]);
  }

  it('tells the right people about each change once, after answering', async () => {
    const memberIds = [idOf(BEN), idOf(CAT)];
    const [first, second] = (await start(ANA, { memberIds })).body.plan.times
      .map(({ id }: { id: string }) => id);
    expect(mocks.after).toHaveBeenCalledTimes(1);
    expect(await newsSent()).toEqual([['started', 'ben', 'cat']]);
    await start(ANA, { memberIds });
    await call(BEN, timesRoute.POST, { timeZone: TIME_ZONE, times: [{ ...friday, startsAt: '2027-01-11T19:00' }] });
    expect(await newsSent()).toEqual([]);

    await answer(BEN, [first]);
    expect(await newsSent()).toEqual([]);
    await answer(CAT, [], true);
    expect(await newsSent()).toEqual([['answered', 'ana']]);
    await answer(CAT, [], true);
    await answer(BEN, [first, second]);
    await answer(ANA, [first]);
    expect(await newsSent()).toEqual([]);

    expect((await pick(BEN, first)).status).toBe(403);
    await pick(ANA, first);
    expect(await newsSent()).toEqual([['picked', 'ben going']]);
    await pick(ANA, first);
    await go(CAT, first, true);
    await go(BEN, first, false);
    expect(await newsSent()).toEqual([]);
    await pick(ANA, second);
    expect(await newsSent()).toEqual([['changed', 'ben going', 'cat']]);

    await call(ANA, planRoute.DELETE);
    expect(await newsSent()).toEqual([['cancelled', 'ben going']]);
    await call(ANA, planRoute.DELETE);
    expect(await newsSent()).toEqual([]);
  });

  it('tells whoever took over once everyone has answered, and nobody about a plan that is over', async () => {
    const { body } = await start(BEN, { memberIds: [idOf(CAT)] });
    expect(await newsSent()).toEqual([['started', 'cat']]);
    await friends.repositoryFor(BEN).leaveCircle(friends.circleIdOf(BEN));
    await answer(CAT, [body.plan.times[0].id]);
    expect(await newsSent([ANA, CAT])).toEqual([['answered', 'ana']]);

    vi.setSystemTime(new Date('2027-01-10T06:00:00Z'));
    expect((await call(ANA, planRoute.DELETE)).status).toBe(204);
    expect(await newsSent()).toEqual([]);
  });

  it('works as before when nothing can be scheduled', async () => {
    const consoleError = consoleSpies[0].mockImplementation(() => {});
    mocks.after.mockImplementation(() => { throw new Error('No request scope.'); });

    expect((await start(ANA)).status).toBe(201);
    expect((await call(ANA, planRoute.DELETE)).status).toBe(204);
    expect(consoleError).toHaveBeenCalledTimes(2);
    consoleError.mockReset();
    mocks.after.mockReset();
  });

  it('lists the plan that comes up first at the top', async () => {
    const [LATER, SOONER] = ['2', '3'].map((digit) => PLAN.replaceAll('1', digit));
    await start(ANA, { id: LATER, times: [{ ...friday, startsAt: '2027-02-01T19:00' }] });
    await start(ANA, { id: SOONER });

    expect((await listOf(ANA)).map(({ id }: PlanView) => id)).toEqual([SOONER, LATER]);
  });

  describe('in a second circle', () => {
    const SECOND = PLAN.replaceAll('1', '4');
    let family = '';
    const placeOf = (who: string) => friends.memberIdOf(who, family);
    const plan = (who: string, handler: Handler, body?: unknown) => call(who, handler, body, SECOND);
    const startSecond = (change: object = {}) =>
      start(ANA, { id: SECOND, memberIds: [placeOf(BEN), placeOf(DAN)], ...change });

    /** Ana and Ben are in both circles, under other names. Dan is in the second. */
    beforeEach(async () => {
      family = await friends.repositoryFor(ANA).createAnotherCircle('Family', 'Mum');
      await friends.repositoryFor(ANA).rotateInviteLink(family, 'family-hash');
      await friends.repositoryFor(BEN).joinAnotherCircle('family-hash', 'Benjamin');
      await friends.repositoryFor(DAN).joinAnotherCircle('family-hash', 'Dan');
    });

    it('starts, answers, picks, changes and cancels with that circle’s people', async () => {
      const started = await startSecond();
      expect(started).toMatchObject({
        body: {
          plan: {
            canManage: true,
            circle: { id: family, name: 'Family' },
            people: [
              { id: placeOf(ANA), isYou: true, name: 'Mum' },
              { id: placeOf(BEN), isYou: false, name: 'Benjamin' },
              { id: placeOf(DAN), isYou: false, name: 'Dan' },
            ],
            startedBy: placeOf(ANA),
          },
        },
        status: 201,
      });
      expect(await startSecond()).toEqual(started);
      const [first, second] = started.body.plan.times.map(({ id }: { id: string }) => id);

      for (const who of [ANA, BEN, DAN]) {
        const { body, status } = await plan(who, answerRoute.PUT, { notThisTime: false, timeIds: [first] });
        expect(status).toBe(200);
        expect(body.plan.people.find(({ isYou }: { isYou: boolean }) => isYou))
          .toMatchObject({ answer: 'times', id: placeOf(who) });
      }
      expect((await plan(BEN, pickRoute.PUT, { timeId: first })).body.code).toBe('access_denied');
      expect(goingOf((await plan(ANA, pickRoute.PUT, { timeId: first })).body.plan))
        .toEqual([['Mum', true], ['Benjamin', true], ['Dan', true]]);
      expect(goingOf((await plan(BEN, goingRoute.PUT, { going: false, timeId: first })).body.plan))
        .toEqual([['Mum', true], ['Benjamin', false], ['Dan', true]]);
      expect((await plan(ANA, pickRoute.PUT, { timeId: second })).status).toBe(200);
      expect((await plan(BEN, timesRoute.POST, {
        timeZone: TIME_ZONE, times: [{ ...friday, startsAt: '2027-01-11T19:00' }],
      })).body.plan.times).toHaveLength(3);
      expect(await plan(CAT, planRoute.GET)).toEqual(NOT_FOUND);
      expect((await plan(ANA, planRoute.DELETE)).status).toBe(204);
      expect(await plan(DAN, planRoute.GET)).toEqual(NOT_FOUND);
    });

    it('lists the plans of every circle, each with its own people and manager', async () => {
      await start(ANA);
      await start(BEN, { id: SECOND, memberIds: [placeOf(ANA)], times: [{ ...friday, startsAt: '2027-01-07T19:00' }] });

      const summary = (await listOf(ANA)).map(({ canManage, circle, id, people }: PlanView) =>
        [id, circle.name, canManage, people.map(({ isYou, name }) => name + (isYou ? '*' : ''))]);
      expect(summary).toEqual([
        [SECOND, 'Family', false, ['Mum*', 'Benjamin']],
        [PLAN, 'Film club', true, ['Ana*', 'Ben']],
      ]);
      expect(await listOf(DAN)).toEqual([]);

      // The first circle's leaver hands on nothing in the second.
      await friends.repositoryFor(BEN).leaveCircle(family);
      expect((await plan(ANA, planRoute.GET)).body.plan)
        .toMatchObject({ canManage: true, people: [{ name: 'Mum' }], startedBy: null });
      await friends.repositoryFor(ANA).leaveCircle(friends.circleIdOf(ANA));
      expect((await listOf(ANA)).map(({ id }: PlanView) => id)).toEqual([SECOND]);
    });

    it('starts nothing for people from two circles at once', async () => {
      for (const memberIds of [
        [idOf(CAT), placeOf(DAN)], [placeOf(DAN), idOf(CAT)], [idOf(BEN), placeOf(BEN)],
        [idOf(ANA), placeOf(DAN)],
      ]) {
        expect(await startSecond({ memberIds, times: [amcShowing] }))
          .toMatchObject({ body: { code: 'member_not_found' }, status: 404 });
      }
      expect(await listOf(ANA)).toEqual([]);
      expect(await newsSent()).toEqual([]);
      expectNoSearch();
    });

    it('tells that circle’s people, never whoever did it, and never names the circle', async () => {
      const sent: Array<[string, string[]]> = [];
      mocks.sendPlanNews.mockImplementation((news) => {
        const { body, title } = planNewsText(news, true);
        expect(title + body).not.toMatch(/Family|Film club/);
        sent.push([title, news.recipients.map(({ memberId }: { memberId: string }) => memberId)]);
      });
      const take = async () => {
        await newsSent();
        return sent.splice(0);
      };

      const { times } = (await startSecond()).body.plan;
      expect(await take()).toEqual([['Mum wants to see The Matrix', [placeOf(BEN), placeOf(DAN)]]]);
      for (const who of [BEN, DAN]) {
        await plan(who, answerRoute.PUT, { notThisTime: false, timeIds: [times[0].id] });
      }
      expect(await take()).toEqual([['Everyone has answered', [placeOf(ANA)]]]);
      await plan(ANA, pickRoute.PUT, { timeId: times[0].id });
      expect(await take())
        .toEqual([[expect.stringContaining('The Matrix: '), [placeOf(BEN), placeOf(DAN)]]]);
      await plan(ANA, planRoute.DELETE);
      expect(await take()).toEqual([
        ['Mum cancelled the plan for The Matrix', [placeOf(BEN), placeOf(DAN)]],
      ]);
      mocks.sendPlanNews.mockReset();
    });
  });
});
