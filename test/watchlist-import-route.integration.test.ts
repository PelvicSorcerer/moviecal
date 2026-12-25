import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const mocks = vi.hoisted(() => ({ authenticateApiRequest: vi.fn() }));

vi.mock('../src/lib/auth/session', () => ({
  authenticateApiRequest: mocks.authenticateApiRequest,
}));

import { GET } from '../src/app/api/watchlist/import/match/route';
import { clearTMDbResponseCache } from '../src/lib/tmdb/client';

const applyAuthCookies = vi.fn();
const fetchMock = vi.fn();

function get(query: string) {
  return GET(new NextRequest(`http://localhost/api/watchlist/import/match?${query}`));
}

function tmdbMovie(id: number, title: string, year: number, votes: number) {
  return { id, title, release_date: `${year}-06-01`, vote_count: votes };
}

/** Answers TMDb searches from a map of "query" or "query|year" to results. */
function stubSearch(answers: Record<string, unknown[]>) {
  fetchMock.mockImplementation(async (url: URL) => {
    const year = url.searchParams.get('primary_release_year');
    const key = `${url.searchParams.get('query')}${year ? `|${year}` : ''}`;
    return Response.json({ results: answers[key] ?? [] });
  });
}

describe('GET /api/watchlist/import/match', () => {
  beforeEach(() => {
    vi.stubEnv('TMDB_API_KEY', 'tmdb-key-for-tests');
    vi.stubGlobal('fetch', fetchMock);
    mocks.authenticateApiRequest.mockResolvedValue({ applyAuthCookies });
  });

  afterEach(() => {
    clearTMDbResponseCache();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.resetAllMocks();
  });

  it('requires a signed-in user', async () => {
    mocks.authenticateApiRequest.mockResolvedValue(
      NextResponse.json({ error: 'Unauthorized.' }, { status: 401 }),
    );

    expect((await get('title=Heat')).status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(['', 'title=%20', `title=${'a'.repeat(201)}`, 'title=Heat&year=95'])(
    'rejects %j',
    async (query) => {
      expect((await get(query)).status).toBe(400);
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it('uses vote counts to settle on the well-known film and keeps the session fresh', async () => {
    stubSearch({ Alien: [tmdbMovie(2, 'Alien', 2015, 4), tmdbMovie(1, 'Alien', 1979, 14000)] });

    const response = await get('title=Alien');

    expect(await response.json()).toMatchObject({
      confidentId: 1,
      candidates: [{ tmdbId: 1, releaseDate: '1979-06-01' }, { tmdbId: 2 }],
    });
    expect(applyAuthCookies).toHaveBeenCalledWith(response);
  });

  it('searches within the given year first', async () => {
    stubSearch({ 'Dune|1984': [tmdbMovie(2, 'Dune', 1984, 3000)] });

    expect(await (await get('title=Dune&year=1984')).json()).toMatchObject({ confidentId: 2 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('looks again without the year when it finds no sure match', async () => {
    stubSearch({
      'Dune|1999': [tmdbMovie(3, 'Dune Buggy', 1999, 1)],
      Dune: [tmdbMovie(1, 'Dune', 2021, 13000), tmdbMovie(3, 'Dune Buggy', 1999, 1)],
    });

    const match = await (await get('title=Dune&year=1999')).json();

    expect(match.confidentId).toBeNull();
    expect(match.candidates.map((movie: { tmdbId: number }) => movie.tmdbId)).toEqual([1, 3]);
  });

  it('reads a bare trailing number as a year only when no film has that title', async () => {
    stubSearch({
      'Alien|1979': [tmdbMovie(1, 'Alien', 1979, 14000)],
      'Blade Runner 2049': [tmdbMovie(5, 'Blade Runner 2049', 2017, 14000)],
    });

    expect(await (await get('title=Alien+1979')).json()).toMatchObject({ confidentId: 1 });
    expect(await (await get('title=Blade+Runner+2049')).json()).toMatchObject({ confidentId: 5 });
  });

  // TMDb answers as recorded from live searches on 2026-12-23.
  it.each([
    ['Land of the Bad', { 'land bad': [
      tmdbMovie(1, 'Land of Bad', 2024, 2000), tmdbMovie(2, 'Bad Land', 2027, 0),
    ] }],
    ['The Time Bandits', {
      'The Time Bandits': [tmdbMovie(3, 'Saga of the Vagabonds, Part One', 1937, 3)],
      'time bandit': [tmdbMovie(1, 'Time Bandits', 1981, 2800)],
    }],
  ])('matches %j to the film it nearly names', async (title, answers) => {
    stubSearch(answers);

    expect(await (await get(new URLSearchParams({ title }).toString())).json())
      .toMatchObject({ confidentId: 1 });
  });

  it('asks about "The Gentleman", with the famous near title first', async () => {
    stubSearch({
      'The Gentleman': [
        tmdbMovie(2, 'The Gentleman Thief', 2026, 5), tmdbMovie(3, 'The Gentleman', 2025, 9),
      ],
      gentlem: [tmdbMovie(1, 'The Gentlemen', 2020, 6000)],
    });

    const match = await (await get('title=The+Gentleman')).json();

    expect(match.confidentId).toBeNull();
    expect(match.candidates.map((movie: { tmdbId: number }) => movie.tmdbId)).toEqual([1, 3, 2]);
  });

  it('suggests, but does not choose, the film behind a typo', async () => {
    stubSearch({ 'redemption shawsh': [tmdbMovie(1, 'The Shawshank Redemption', 1994, 27000)] });

    expect(await (await get('title=Shawshenk+Redemption')).json())
      .toMatchObject({ confidentId: null, candidates: [{ tmdbId: 1 }] });
  });

  it('reports a failed movie search as an error, not as no match', async () => {
    fetchMock.mockResolvedValue(new Response('nope', { status: 401 }));

    expect((await get('title=Heat')).status).toBe(502);
  });
});
