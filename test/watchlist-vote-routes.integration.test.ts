/** MOV-715: names, movies for a vote on one phone, tonight's vote (MOV-745), who is told about it (MOV-719) and tonight's pick, on /api/v1 and on the website's routes. */
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LIST, createVotesWorld, votableMovie } from './support/mocks/votes-world';

const mocks = vi.hoisted(() => ({
  after: vi.fn(),
  sendVoteNews: vi.fn(),
  createSupabaseVoteRepository: vi.fn(),
  resolveAuthTokensWithClient: vi.fn(),
}));

vi.mock('next/server', async (load) => ({ ...await load<object>(), after: mocks.after }));
vi.mock('../src/lib/notifications/send-vote-news', () => ({ sendVoteNews: mocks.sendVoteNews }));
vi.mock('../src/lib/auth/identity', () => ({
  resolveAuthTokensWithClient: mocks.resolveAuthTokensWithClient,
}));
vi.mock('../src/lib/supabase/server', () => ({
  createServerSupabaseClient: vi.fn(),
  createServerSupabaseServiceRoleClient: vi.fn(),
}));
vi.mock('../src/lib/supabase/watchlist-vote', () => ({
  createSupabaseVoteRepository: mocks.createSupabaseVoteRepository,
}));

import * as v1OnePhone from '../src/app/api/v1/watchlists/[watchlistId]/one-phone-vote/route';
import * as v1Me from '../src/app/api/v1/watchlists/[watchlistId]/people/me/route';
import * as v1People from '../src/app/api/v1/watchlists/[watchlistId]/people/route';
import * as v1Pick from '../src/app/api/v1/watchlists/[watchlistId]/pick/route';
import * as v1Answers from '../src/app/api/v1/watchlists/[watchlistId]/vote/[voteId]/answers/route';
import * as v1Finish from '../src/app/api/v1/watchlists/[watchlistId]/vote/[voteId]/finish/route';
import * as v1More from '../src/app/api/v1/watchlists/[watchlistId]/vote/[voteId]/more/route';
import * as v1End from '../src/app/api/v1/watchlists/[watchlistId]/vote/[voteId]/route';
import * as v1Vote from '../src/app/api/v1/watchlists/[watchlistId]/vote/route';
import * as webOnePhone from '../src/app/api/watchlist/shared/[watchlistId]/one-phone-vote/route';
import * as webMe from '../src/app/api/watchlist/shared/[watchlistId]/people/me/route';
import * as webPeople from '../src/app/api/watchlist/shared/[watchlistId]/people/route';
import * as webPick from '../src/app/api/watchlist/shared/[watchlistId]/pick/route';
import * as webAnswers from '../src/app/api/watchlist/shared/[watchlistId]/vote/[voteId]/answers/route';
import * as webFinish from '../src/app/api/watchlist/shared/[watchlistId]/vote/[voteId]/finish/route';
import * as webMore from '../src/app/api/watchlist/shared/[watchlistId]/vote/[voteId]/more/route';
import * as webEnd from '../src/app/api/watchlist/shared/[watchlistId]/vote/[voteId]/route';
import * as webVote from '../src/app/api/watchlist/shared/[watchlistId]/vote/route';

const [ANA, BEN, CAT, EVE] = ['account-ana', 'account-ben', 'account-cat', 'account-eve'];
const NOBODY = '99999999-9999-4999-8999-999999999999';
const NOT_FOUND = { body: { code: 'list_not_found', error: 'Watchlist not found.' }, status: 404 };
const refused = (status: number, code: string) => ({ body: { code, error: expect.any(String) }, status });

const V1 = {
  onePhone: v1OnePhone.POST, people: v1People.GET, pick: v1Pick.GET, setName: v1Me.PUT, setPick: v1Pick.PUT,
  answers: v1Answers.PUT, end: v1End.DELETE, finish: v1Finish.PUT, more: v1More.POST,
  start: v1Vote.POST, vote: v1Vote.GET,
};
const WEB: Record<keyof typeof V1, unknown> = {
  onePhone: webOnePhone.POST, people: webPeople.GET, pick: webPick.GET, setName: webMe.PUT, setPick: webPick.PUT,
  answers: webAnswers.PUT, end: webEnd.DELETE, finish: webFinish.PUT, more: webMore.POST,
  start: webVote.POST, vote: webVote.GET,
};
type Name = keyof typeof V1;
type Surface = 'v1' | 'web';
type Handler = (request: NextRequest, context: {
  params: Promise<{ voteId: string; watchlistId: string }>;
}) => Promise<Response>;

const BEARER = { authorization: 'Bearer valid-token' };
const COOKIES = { cookie: 'moviecal-access-token=a; moviecal-refresh-token=r' };

let world = createVotesWorld([]);
let surface: Surface = 'v1';

async function call(who: string | null, name: Name, body?: unknown, options: {
  headers?: Record<string, string>; listId?: string; voteId?: string;
} = {}) {
  mocks.resolveAuthTokensWithClient.mockImplementation(async (_client, tokens) => ({
    refreshedSession: null, shouldClearCookies: false,
    user: tokens && who ? { email: `${who}@example.com`, id: who } : null,
  }));
  mocks.createSupabaseVoteRepository.mockReturnValue(world.repositoryFor(who ?? ''));
  const handler = (surface === 'v1' ? V1 : WEB)[name] as Handler;
  const response = await handler(new NextRequest('https://moviecal.test/api', {
    body: JSON.stringify(body), headers: options.headers ?? (surface === 'v1' ? BEARER : COOKIES),
    method: 'POST',
  }), {
    params: Promise.resolve({
      voteId: options.voteId ?? NOBODY, watchlistId: options.listId ?? LIST.toUpperCase(),
    }),
  });
  const text = await response.text();
  // No answer may name an account.
  expect(text).not.toMatch(/account-|@example|userId|user_id|email/);

  return { body: text ? JSON.parse(text) : null, status: response.status };
}

const ids = (movies: Array<{ movie: { id: number } }>) => movies.map(({ movie }) => movie.id);
const start = (who = ANA, others = [BEN]) => call(who, 'start', { memberIds: others.map(world.idOf) });
/** Answers with a letter for each movie offered so far, then finishes. */
async function vote(who: string, voteId: string, letters: string) {
  const { body } = await call(who, 'vote');
  const words = { f: 'fine', n: 'no', y: 'yes' } as Record<string, string>;
  const answers = Object.fromEntries([...letters].map((letter, index) =>
    [body.vote.movies[index].movie.tmdbId, words[letter]]));
  expect((await call(who, 'answers', { answers }, { voteId })).status).toBe(200);
  return call(who, 'finish', undefined, { voteId });
}

const EVERY: Array<[Name, unknown]> = [
  ['people', undefined], ['setName', { name: 'Eve' }], ['setName', {}], ['onePhone', {}],
  ['onePhone', { memberIds: ['30000000-0000-4000-8000-000000000001'] }], ['pick', undefined],
  ['setPick', { tmdbId: 601 }], ['setPick', {}],
  ['vote', undefined], ['start', { memberIds: ['30000000-0000-4000-8000-000000000001'] }], ['start', {}],
  ['answers', { answers: { 601: 'yes' } }], ['answers', {}], ['finish', undefined], ['more', undefined],
  ['end', undefined],
];

describe.each<Surface>(['v1', 'web'])('voting together on the %s routes', (current) => {
  const consoleSpies = (['error', 'warn', 'info', 'log'] as const).map((method) => vi.spyOn(console, method));

  beforeEach(() => {
    vi.clearAllMocks();
    surface = current;
    world = createVotesWorld(Array.from({ length: 11 }, (_, index) => votableMovie(index + 1)));
    world.join(ANA, 'Ana');
    world.join(BEN, 'Ben');
    world.join(CAT, null);
  });

  // Nothing about a vote is ever logged, whatever happens.
  afterEach(() => { for (const spy of consoleSpies) expect(spy).not.toHaveBeenCalled(); });

  it('needs its own kind of sign-in', async () => {
    for (const [name, body] of EVERY) {
      expect((await call(null, name, body)).status, name).toBe(401);
      // Ana's, but the kind that only the other surface takes.
      const headers = current === 'v1' ? COOKIES : BEARER;
      expect((await call(ANA, name, body, { headers })).status, name).toBe(401);
    }
    expect(mocks.createSupabaseVoteRepository).not.toHaveBeenCalled();
  });

  it('answers an outsider, an unknown list and a bad id the same, whatever they send', async () => {
    const voteId = (await start()).body.vote.id;
    for (const [name, sent] of EVERY) {
      expect(await call(EVE, name, sent, { voteId }), name).toEqual(NOT_FOUND);
      expect(await call(ANA, name, sent, { listId: NOBODY }), name).toEqual(NOT_FOUND);
      expect(await call(ANA, name, sent, { listId: 'nonsense' }), name).toEqual(NOT_FOUND);
    }
  });

  it('lets each person choose their own name', async () => {
    expect(await call(CAT, 'people')).toEqual({
      body: { people: [
        { id: world.idOf(ANA), isYou: false, name: 'Ana' },
        { id: world.idOf(BEN), isYou: false, name: 'Ben' },
        { id: world.idOf(CAT), isYou: true, name: null },
      ] },
      status: 200,
    });
    for (const name of ['', '  ', 'x'.repeat(41), 7, undefined, 'a\u0000b']) {
      expect(await call(CAT, 'setName', { name })).toEqual(refused(400, 'invalid_input'));
    }
    const { body } = await call(CAT, 'setName', { name: '  Cat \n B ' });
    expect(body.people[2]).toEqual({ id: world.idOf(CAT), isYou: true, name: 'Cat B' });
  });

  it('starts one vote at a time, with everyone asked', async () => {
    expect(await call(ANA, 'vote')).toEqual({ body: { vote: null }, status: 200 });
    const first = await start();
    expect(first.status).toBe(201);
    expect(first.body).toEqual({ started: true, vote: {
      everyoneFinished: false,
      id: expect.any(String),
      movies: expect.any(Array),
      people: [
        { finished: false, id: world.idOf(ANA), isYou: true, name: 'Ana' },
        { finished: false, id: world.idOf(BEN), isYou: false, name: 'Ben' },
      ],
      place: 'home',
      result: null,
      startedAt: '2026-12-29T01:00:00.000Z',
      youAreInIt: true,
    } });
    expect(ids(first.body.vote.movies)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(first.body.vote.movies[0]).toEqual({
      genres: ['Drama'],
      movie: {
        id: 1, overview: null, posterPath: '/1.jpg', releaseDate: '2020-05-14',
        nearHome: { checkedOn: null, status: 'unknown' },
        showtimesDates: expect.any(Object), theaterStatus: 'unknown', title: 'Movie 1', tmdbId: 601,
      },
      place: null,
      runtimeMinutes: 91,
      yourAnswer: null,
    });

    // The same again, and someone else starting one, open the vote that is going.
    expect(await start()).toEqual({ body: { ...first.body, started: false }, status: 200 });
    const other = await start(CAT, [ANA]);
    expect(other).toMatchObject({
      body: { started: false, vote: { id: first.body.vote.id, movies: [], result: null, youAreInIt: false } },
      status: 200,
    });
  });

  it('reads a vote for a theater, and keeps where from someone who wasn’t asked', async () => {
    const showing = {
      bookingUrl: null, city: 'Rogers', distanceMiles: 4.2, format: null, source: 'api-cinema',
      startsAt: '2026-12-30T19:30', startsAtMoment: new Date(Date.now() + 60 * 60_000).toISOString(),
      theaterName: 'Towne Cinema',
    };
    await world.repositoryFor(ANA).start(LIST, [world.idOf(BEN)], [1, 2], {
      date: '2026-12-30', showings: new Map([[1, [showing]], [2, [{ ...showing, startsAtMoment: new Date(0).toISOString() }]]]),
      zip: '72712',
    });
    const { body: { vote: seen } } = await call(BEN, 'vote');
    expect(seen).toMatchObject({
      credits: [{ name: 'API Cinéma', url: 'https://api-cinema.com' }], date: '2026-12-30', place: 'theater',
      ranOut: 1, zip: '72712',
    });
    expect(ids(seen.movies)).toEqual([1]);
    expect(seen.movies[0].showings).toEqual([showing]);
    const other = await call(CAT, 'vote');
    expect(other.body.vote).toMatchObject({ movies: [], place: 'theater', youAreInIt: false });
    expect(JSON.stringify(other.body)).not.toMatch(/72712|Towne|zip|showings|ranOut|credits|date/);
  });

  it('refuses a vote with nobody else, a stranger, or no name', async () => {
    for (const memberIds of [undefined, 'x', [], [world.idOf(ANA)]]) {
      expect(await call(ANA, 'start', { memberIds })).toEqual(refused(400, 'invalid_input'));
    }
    for (const memberIds of [[NOBODY], [world.idOf(BEN), 'nonsense'], [null]]) {
      expect(await call(ANA, 'start', { memberIds })).toEqual(refused(404, 'member_not_found'));
    }
    expect(await start(CAT, [ANA])).toEqual(refused(409, 'name_required'));
    expect((await call(ANA, 'vote')).body.vote).toBeNull();
  });

  it('leaves out what someone voting has watched, and says when nothing is left', async () => {
    world.watch(CAT, 2);
    world.watch(BEN, 1, 3, 4, 5, 6);
    const { body } = await start();
    expect(ids(body.vote.movies)).toEqual([2, 7, 8, 9, 10, 11]);
    await call(ANA, 'end', undefined, { voteId: body.vote.id });
    world.watch(BEN, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11);
    expect(await start()).toEqual(refused(409, 'no_movies'));
    expect((await start(ANA, [CAT])).status).toBe(201);
  });

  it('offers what TMDb says can be watched at home, however the vote goes', async () => {
    // The first three are in theaters only, and the rest can be streamed, in theaters or not.
    for (let id = 1; id <= 11; id += 1) {
      world.atHome.set(600 + id, { firstHomeRelease: null, isSold: false, isWatchable: id > 3 });
    }
    const memberIds = [world.idOf(BEN)];
    expect(ids((await call(ANA, 'onePhone', { memberIds })).body.movies)).toEqual([4, 5, 6, 7, 8, 9, 10, 11]);
    expect(await call(ANA, 'onePhone', { memberIds, offered: [604, 605, 606, 607, 608, 609, 610, 611] }))
      .toEqual(refused(409, 'no_movies'));

    const { id: voteId, movies } = (await start()).body.vote;
    expect(ids(movies)).toEqual([4, 5, 6, 7, 8, 9, 10, 11]);
    for (const who of [ANA, BEN]) await vote(who, voteId, 'nnnnnnnn');
    expect(await call(ANA, 'more', undefined, { voteId })).toEqual(refused(409, 'no_movies'));
    world.atHome.set(602, { firstHomeRelease: '2026-01-01', isSold: true, isWatchable: false });
    const more = await call(ANA, 'more', undefined, { voteId });
    expect(ids(more.body.vote.movies)).toEqual([4, 5, 6, 7, 8, 9, 10, 11, 2]);
  });

  it('shows no result before everyone has finished, then totals without names', async () => {
    const voteId = (await start(ANA, [BEN])).body.vote.id;
    const waiting = await vote(ANA, voteId, 'nyyyffyn');
    expect(waiting.body.vote).toMatchObject({ everyoneFinished: false, result: null });
    expect(waiting.body.vote.people.map((person: { finished: boolean }) => person.finished)).toEqual([true, false]);
    // Ben learns that Ana has finished, and nothing about what she said.
    const seen = await call(BEN, 'vote');
    expect(seen.body.vote.result).toBeNull();
    expect(JSON.stringify(seen.body)).not.toMatch(/"(yes|no|fine|totals)"/);

    const done = await vote(BEN, voteId, 'yfynffyn');
    expect(done.body.vote.result).toEqual({
      movies: [
        [603, 2, 0, 0], [607, 2, 0, 0], [602, 1, 1, 0], [605, 0, 2, 0], [606, 0, 2, 0],
        [601, 1, 0, 1], [604, 1, 0, 1], [608, 0, 0, 2],
      ].map(([tmdbId, yes, fine, no]) => ({ fine, no, tmdbId, yes })),
      nothingSuitsEveryone: false,
    });
    expect((await call(ANA, 'vote')).body.vote.result).toEqual(done.body.vote.result);
    // Someone on the list who wasn't asked sees who voted, and no more.
    expect((await call(CAT, 'vote')).body.vote).toMatchObject({ movies: [], result: null });
  });

  it('checks answers, and takes the same ones again', async () => {
    const voteId = (await start(ANA, [CAT])).body.vote.id;
    for (const answers of [undefined, {}, [], 'yes', { 601: 'maybe' }, { 601: null }, { x: 'yes' }, { '0': 'yes' }]) {
      expect(await call(ANA, 'answers', { answers }, { voteId })).toEqual(refused(400, 'invalid_input'));
    }
    expect(await call(CAT, 'answers', { answers: { 601: 'yes' } }, { voteId })).toEqual(refused(409, 'name_required'));
    await call(CAT, 'setName', { name: 'Cat' });
    // One at a time. Movies not in the vote are skipped.
    const { body } = await call(CAT, 'answers', { answers: { 601: 'yes', 611: 'no' } }, { voteId });
    expect(body.vote.movies.map((movie: { yourAnswer: string }) => movie.yourAnswer))
      .toEqual(['yes', ...Array(7).fill(null)]);
    expect(await call(CAT, 'finish', undefined, { voteId })).toEqual(refused(409, 'answers_missing'));

    await vote(CAT, voteId, 'yyyyyyyy');
    await vote(ANA, voteId, 'yyyyyyyy');
    expect((await call(CAT, 'finish', undefined, { voteId })).status).toBe(200);
    expect((await call(CAT, 'answers', { answers: { 601: 'yes' } }, { voteId })).status).toBe(200);
    expect(await call(CAT, 'answers', { answers: { 601: 'no' } }, { voteId })).toEqual(refused(409, 'answers_closed'));
  });

  it('adds movies once everyone has finished, never the same one, until there are none', async () => {
    const voteId = (await start()).body.vote.id;
    await vote(ANA, voteId, 'nnnnnnnn');
    const more = () => call(ANA, 'more', undefined, { voteId });
    expect(await more()).toMatchObject({ body: { added: false }, status: 200 });
    expect((await vote(BEN, voteId, 'yyyyyyyy')).body.vote.result.nothingSuitsEveryone).toBe(true);

    const added = await more();
    expect(added).toMatchObject({ body: { added: true, vote: { everyoneFinished: false, result: null } }, status: 200 });
    expect(ids(added.body.vote.movies)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    // Sent again, or by both at once: one set, and earlier answers stay.
    expect(await more()).toEqual({ body: { ...added.body, added: false }, status: 200 });
    expect(added.body.vote.movies[0].yourAnswer).toBe('no');

    await vote(ANA, voteId, 'nnnnnnnnyyy');
    await vote(BEN, voteId, 'yyyyyyyyyyy');
    expect(await more()).toEqual(refused(409, 'no_movies'));
    expect((await call(ANA, 'vote')).body.vote.result.movies[0].tmdbId).toBe(609);
  });

  /** What is sent after the answers so far, as who hears what. */
  async function told() {
    // Nothing is sent before the request has been answered.
    expect(mocks.sendVoteNews).not.toHaveBeenCalled();
    for (const [send] of mocks.after.mock.calls.splice(0)) await send();
    const news = mocks.sendVoteNews.mock.calls.splice(0).map(([sent]) => sent);
    // No answer, movie or result is even passed on.
    for (const sent of news) {
      expect(Object.keys(sent).sort())
        .toEqual(['actorId', 'actorName', 'kind', 'place', 'recipientIds', 'startedAt', 'voteId']);
    }

    return news.map(({ actorName, kind, recipientIds }) => [actorName, kind, recipientIds]);
  }

  it('tells the others once about a start, more movies and the result', async () => {
    const [ana, ben, cat] = [ANA, BEN, CAT].map(world.idOf);
    await call(CAT, 'setName', { name: 'Cat' });
    await start(ANA, []);
    expect(await told()).toEqual([]);
    const voteId = (await start(ANA, [BEN, CAT])).body.vote.id;
    expect(await told()).toEqual([['Ana', 'vote-started', [ben, cat]]]);
    await start(ANA, [BEN, CAT]);
    await start(BEN, [ANA]);
    expect(await told()).toEqual([]);

    await vote(ANA, voteId, 'nnnnnnnn');
    await vote(BEN, voteId, 'yyyyyyyy');
    await call(ANA, 'more', undefined, { voteId });
    await call(CAT, 'finish', undefined, { voteId });
    expect(await told()).toEqual([]);
    await vote(CAT, voteId, 'yyyyyyyy');
    expect(await told()).toEqual([['Cat', 'vote-finished', [ana, ben]]]);
    for (const who of [CAT, ANA]) await call(who, 'finish', undefined, { voteId });
    expect(await told()).toEqual([]);

    await call(BEN, 'more', undefined, { voteId });
    expect(await told()).toEqual([['Ben', 'vote-more', [ana, cat]]]);
    await call(BEN, 'more', undefined, { voteId });
    await call(ANA, 'more', undefined, { voteId });
    expect(await told()).toEqual([]);
    for (const who of [CAT, BEN, ANA]) await vote(who, voteId, 'yyyyyyyyyyy');
    expect(await told()).toEqual([['Ana', 'vote-finished', [ben, cat]]]);
    await call(ANA, 'more', undefined, { voteId });
    await call(ANA, 'end', undefined, { voteId });
    expect(await told()).toEqual([]);
  });

  it('tells nobody about a vote on one phone, a name or a pick', async () => {
    await call(ANA, 'onePhone', { memberIds: [world.idOf(BEN)] });
    await call(ANA, 'setName', { name: 'Anna' });
    await call(ANA, 'setPick', { tmdbId: 602 });
    expect(mocks.after).not.toHaveBeenCalled();
  });

  it('starts the vote also when telling people can’t be scheduled', async () => {
    const [onError] = consoleSpies;
    onError.mockImplementation(() => {});
    mocks.after.mockImplementation(() => { throw new Error('No request scope.'); });
    expect((await start()).status).toBe(201);
    expect(onError).toHaveBeenCalledTimes(1);
    mocks.after.mockReset();
    onError.mockReset();
  });

  it('refuses changes to a vote that is over or that someone is not in', async () => {
    const voteId = (await start()).body.vote.id;
    const answers = { answers: { 601: 'yes' } };
    for (const [name, body] of [['answers', answers], ['finish'], ['more']] as Array<[Name, unknown]>) {
      expect(await call(CAT, name, body, { voteId }), name).toEqual(refused(403, 'not_in_vote'));
      expect(await call(ANA, name, body), name).toEqual(refused(409, 'vote_over'));
      expect(await call(ANA, name, body, { voteId: 'nonsense' }), name).toEqual(refused(409, 'vote_over'));
    }
    expect(await call(CAT, 'end', undefined, { voteId })).toEqual(refused(403, 'not_in_vote'));
    // Ending another vote, as a late request would, leaves this one.
    expect((await call(ANA, 'end')).status).toBe(204);
    expect((await call(ANA, 'vote')).body.vote.id).toBe(voteId);
    expect((await call(BEN, 'end', undefined, { voteId })).status).toBe(204);
    expect((await call(BEN, 'end', undefined, { voteId })).status).toBe(204);
    expect(await call(ANA, 'answers', answers, { voteId })).toEqual(refused(409, 'vote_over'));
  });

  it('chooses movies for one phone without what anyone voting has watched', async () => {
    world.watch(CAT, 1);
    const ask = (offered?: unknown) => call(ANA, 'onePhone', { memberIds: [world.idOf(CAT)], offered });
    const { body, status } = await ask();
    expect(status).toBe(200);
    expect(ids(body.movies)).toEqual([2, 3, 4, 5, 6, 7, 8, 9]);
    expect(body.movies[0]).toEqual({
      genres: ['Drama'],
      movie: {
        id: 2, overview: null, posterPath: '/2.jpg', releaseDate: '2020-05-14',
        nearHome: { checkedOn: null, status: 'unknown' },
        showtimesDates: expect.any(Object), theaterStatus: 'unknown', title: 'Movie 2', tmdbId: 602,
      },
      place: null,
      runtimeMinutes: 92,
    });
    const shown = [602, 603, 604, 605, 606, 607, 608, 609];
    expect(ids((await ask(shown)).body.movies)).toEqual([10, 11]);
    expect(await ask([...shown, 610, 611])).toEqual(refused(409, 'no_movies'));
    expect(await ask(['602'])).toEqual(refused(400, 'invalid_input'));
    // With Ben instead, who hasn't watched anything.
    expect(ids((await call(ANA, 'onePhone', { memberIds: [world.idOf(BEN)] })).body.movies)[0]).toBe(1);
  });

  it('goes by everyone’s order, else the list’s, and says each movie’s place', async () => {
    const seen = (movies: Array<{ movie: { id: number }; place: unknown }>) =>
      movies.map(({ movie, place }) => [movie.id, place]);
    const onePhone = async () =>
      seen((await call(ANA, 'onePhone', { memberIds: [world.idOf(CAT)] })).body.movies);
    const inList = (id: number, position: number) => [id, { order: 'list', position }];
    const inEveryones = (id: number, position: number) => [id, { order: 'everyone', position }];

    world.orders.list = [11, 10, 9];
    world.watch(CAT, 10);
    const byList = [
      inList(11, 1), inList(9, 3), [1, null], [2, null], [3, null], [4, null], [5, null], [6, null],
    ];
    expect(await onePhone()).toEqual(byList);

    // Cat has no part in Ana and Ben's vote, and everyone's order still counts.
    world.orders.everyone = [4, 11, 2];
    const byEveryone = [
      inEveryones(4, 1), inEveryones(11, 2), inEveryones(2, 3), [1, null], [3, null], [5, null],
      [6, null], [7, null],
    ];
    expect(await onePhone()).toEqual(byEveryone);
    const { body } = await start();
    expect(seen(body.vote.movies)).toEqual(byEveryone);
    expect(seen((await call(BEN, 'vote')).body.vote.movies)).toEqual(byEveryone);
  });

  it('counts answers before the order, and keeps the movies when the order changes', async () => {
    world.orders.list = [8, 7, 6, 5, 4, 3, 2, 1];
    const voteId = (await start()).body.vote.id;
    await vote(ANA, voteId, 'yfyynffy');
    // Changed while they vote: the same movies in the same order, with their new places.
    world.orders.list = [11, 10, 9, 1, 2];
    const { body } = await vote(BEN, voteId, 'fyyyyffy');
    expect(ids(body.vote.movies)).toEqual([8, 7, 6, 5, 4, 3, 2, 1]);
    expect(body.vote.movies.map(({ place }: { place: { position: number } | null }) => place?.position))
      .toEqual([undefined, undefined, undefined, undefined, undefined, undefined, 5, 4]);
    // 1 was offered last and has the most yes. Equal ones are as offered: 6, 5 and 8, 7 and 3, 2.
    expect(body.vote.result.movies.map(({ tmdbId }: { tmdbId: number }) => tmdbId - 600))
      .toEqual([6, 5, 1, 8, 7, 3, 2, 4]);
    // More go by the order as it is now. Voting and picking left it alone.
    const more = await call(ANA, 'more', undefined, { voteId });
    expect(ids(more.body.vote.movies).slice(8)).toEqual([11, 10, 9]);
    await call(ANA, 'setPick', { tmdbId: 601 });
    expect(world.orders).toEqual({ everyone: null, list: [11, 10, 9, 1, 2] });
  });

  it('refuses to choose for nobody else, or for a stranger', async () => {
    for (const memberIds of [undefined, 'x', [], [world.idOf(ANA)]]) {
      expect(await call(ANA, 'onePhone', { memberIds })).toEqual(refused(400, 'invalid_input'));
    }
    for (const memberIds of [[NOBODY], [world.idOf(BEN), 'nonsense'], [null]]) {
      expect(await call(ANA, 'onePhone', { memberIds })).toEqual(refused(404, 'member_not_found'));
    }
  });

  it('sets and reads tonight’s pick', async () => {
    expect(await call(ANA, 'pick')).toEqual({ body: { pick: null }, status: 200 });
    for (const tmdbId of [undefined, null, '601', 601.5]) {
      expect(await call(ANA, 'setPick', { tmdbId })).toEqual(refused(400, 'invalid_input'));
    }
    expect(await call(ANA, 'setPick', { tmdbId: 999 })).toEqual(refused(404, 'movie_not_found'));
    const picked = await call(CAT, 'setPick', { tmdbId: 602 });
    expect(picked).toMatchObject({
      body: { pick: { movie: { id: 2, tmdbId: 602 }, pickedAt: '2026-12-29T02:00:00.000Z', pickedBy: world.idOf(CAT) } },
      status: 200,
    });
    expect(await call(CAT, 'setPick', { tmdbId: 602 })).toEqual(picked);
    expect(await call(ANA, 'pick')).toEqual(picked);
    await start();
    expect((await call(ANA, 'pick')).body.pick).toBeNull();
  });
});

it('lets a vote started in the app be answered on the website', async () => {
  world = createVotesWorld([votableMovie(1), votableMovie(2)]);
  world.join(ANA, 'Ana');
  world.join(BEN, 'Ben');
  surface = 'v1';
  const voteId = (await start()).body.vote.id;
  await vote(ANA, voteId, 'yf');
  surface = 'web';
  const done = await vote(BEN, voteId, 'yy');
  surface = 'v1';
  expect((await call(ANA, 'vote')).body.vote.result).toEqual(done.body.vote.result);
});
