/** MOV-715: names, movies for a vote on one phone, and tonight's pick, on /api/v1 and on the website's routes. */
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LIST, createVotesWorld, votableMovie } from './support/mocks/votes-world';

const mocks = vi.hoisted(() => ({
  createSupabaseVoteRepository: vi.fn(),
  resolveAuthTokensWithClient: vi.fn(),
}));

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
import * as webOnePhone from '../src/app/api/watchlist/shared/[watchlistId]/one-phone-vote/route';
import * as webMe from '../src/app/api/watchlist/shared/[watchlistId]/people/me/route';
import * as webPeople from '../src/app/api/watchlist/shared/[watchlistId]/people/route';
import * as webPick from '../src/app/api/watchlist/shared/[watchlistId]/pick/route';

const [ANA, BEN, CAT, EVE] = ['account-ana', 'account-ben', 'account-cat', 'account-eve'];
const NOBODY = '99999999-9999-4999-8999-999999999999';
const NOT_FOUND = { body: { code: 'list_not_found', error: 'Watchlist not found.' }, status: 404 };
const refused = (status: number, code: string) => ({ body: { code, error: expect.any(String) }, status });

const V1 = {
  onePhone: v1OnePhone.POST, people: v1People.GET, pick: v1Pick.GET, setName: v1Me.PUT, setPick: v1Pick.PUT,
};
const WEB: Record<keyof typeof V1, unknown> = {
  onePhone: webOnePhone.POST, people: webPeople.GET, pick: webPick.GET, setName: webMe.PUT, setPick: webPick.PUT,
};
type Name = keyof typeof V1;
type Surface = 'v1' | 'web';
type Handler = (request: NextRequest, context: {
  params: Promise<{ watchlistId: string }>;
}) => Promise<Response>;

const BEARER = { authorization: 'Bearer valid-token' };
const COOKIES = { cookie: 'moviecal-access-token=a; moviecal-refresh-token=r' };

let world = createVotesWorld([]);
let surface: Surface = 'v1';

async function call(who: string | null, name: Name, body?: unknown, options: {
  headers?: Record<string, string>; listId?: string;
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
    params: Promise.resolve({ watchlistId: options.listId ?? LIST.toUpperCase() }),
  });
  const text = await response.text();
  // No answer may name an account.
  expect(text).not.toMatch(/account-|@example|userId|user_id|email/);

  return { body: text ? JSON.parse(text) : null, status: response.status };
}

const ids = (movies: Array<{ movie: { id: number } }>) => movies.map(({ movie }) => movie.id);
const EVERY: Array<[Name, unknown]> = [
  ['people', undefined], ['setName', { name: 'Eve' }], ['setName', {}], ['onePhone', {}],
  ['onePhone', { memberIds: ['30000000-0000-4000-8000-000000000001'] }], ['pick', undefined],
  ['setPick', { tmdbId: 601 }], ['setPick', {}],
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
    for (const [name, sent] of EVERY) {
      expect(await call(EVE, name, sent), name).toEqual(NOT_FOUND);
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
        showtimesDates: expect.any(Object), title: 'Movie 2', tmdbId: 602,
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
    for (const tmdbId of [undefined, '601', 999]) {
      expect(await call(ANA, 'setPick', { tmdbId })).toEqual(refused(404, 'movie_not_found'));
    }
    const picked = await call(CAT, 'setPick', { tmdbId: 602 });
    expect(picked).toMatchObject({
      body: { pick: { movie: { id: 2, tmdbId: 602 }, pickedAt: '2026-12-29T02:00:00.000Z', pickedBy: world.idOf(CAT) } },
      status: 200,
    });
    expect(await call(CAT, 'setPick', { tmdbId: 602 })).toEqual(picked);
    expect(await call(ANA, 'pick')).toEqual(picked);
  });
});
