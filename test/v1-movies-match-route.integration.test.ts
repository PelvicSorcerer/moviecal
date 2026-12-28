import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  resolveAuthTokensWithClient: vi.fn(),
  createServerSupabaseClient: vi.fn(),
}));

vi.mock('../src/lib/auth/identity', () => ({
  resolveAuthTokensWithClient: mocks.resolveAuthTokensWithClient,
}));

vi.mock('../src/lib/supabase/server', () => ({
  createServerSupabaseClient: mocks.createServerSupabaseClient,
}));

import { GET } from '../src/app/api/v1/movies/match/route';
import { clearTMDbResponseCache } from '../src/lib/tmdb/client';

const fetchMock = vi.fn();

function get(line: string | null, token: string | null = 'valid-token') {
  const url = new URL('https://moviecal.test/api/v1/movies/match');
  if (line !== null) url.searchParams.set('line', line);

  return GET(new Request(url, {
    headers: token === null ? {} : { authorization: `Bearer ${token}` },
  }));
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

describe('GET /api/v1/movies/match', () => {
  beforeEach(() => {
    vi.stubEnv('TMDB_API_KEY', 'tmdb-key-for-tests');
    vi.stubEnv('TMDB_ACCESS_TOKEN', '');
    vi.stubGlobal('fetch', fetchMock);
    mocks.resolveAuthTokensWithClient.mockResolvedValue({ user: { id: 'user-1' } });
  });

  afterEach(() => {
    clearTMDbResponseCache();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.resetAllMocks();
  });

  it('requires a bearer token', async () => {
    const response = await get('Heat', null);

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({ error: 'Unauthorized.' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects a token that resolves to nobody, without refreshing it', async () => {
    mocks.resolveAuthTokensWithClient.mockResolvedValue({ user: null });

    expect((await get('Heat', 'expired')).status).toBe(401);
    expect(mocks.createServerSupabaseClient).toHaveBeenCalledWith('expired');
    expect(mocks.resolveAuthTokensWithClient).toHaveBeenCalledWith(
      undefined,
      { accessToken: 'expired', refreshToken: '' },
      { allowRefresh: false },
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([null, '', '   ', 'a'.repeat(501)])('rejects the line %j', async (line) => {
    expect((await get(line)).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    '- Heat (1995)',
    '1. Heat (1995)',
    '[x] Heat (1995)',
    '2) Heat [1995] ★★★★',
    '+ Heat (1995) - loved it',
  ])('reads %j as the website does', async (line) => {
    stubSearch({ 'Heat|1995': [tmdbMovie(1, 'Heat', 1995, 7000)] });

    await expect((await get(line)).json()).resolves.toMatchObject({
      query: { line, title: 'Heat', year: 1995 },
      candidates: [{ tmdbId: 1, title: 'Heat', releaseDate: '1995-06-01' }],
      confidentId: 1,
    });
  });

  it('uses the same looser searches as the website', async () => {
    stubSearch({ 'redemption shawsh': [tmdbMovie(1, 'The Shawshank Redemption', 1994, 27000)] });

    await expect((await get('Shawshenk Redemption')).json()).resolves.toMatchObject({
      candidates: [{ tmdbId: 1 }],
      confidentId: null,
    });
  });

  it('weighs the "&" film against one spelled with "and"', async () => {
    const older = tmdbMovie(43818, 'Pride and Prejudice', 1940, 900);
    const newer = tmdbMovie(4348, 'Pride & Prejudice', 2005, 8000);
    stubSearch({ 'Pride and Prejudice': [older], 'Pride Prejudice': [newer, older] });

    await expect((await get('Pride and Prejudice')).json()).resolves.toMatchObject({
      candidates: [{ tmdbId: 4348 }, { tmdbId: 43818 }],
      confidentId: null,
    });
  });

  it('answers a line with no title without searching', async () => {
    const response = await get('- ★★★★');

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      query: null,
      candidates: [],
      confidentId: null,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('searches for only the first 200 characters of a long title, as the website does', async () => {
    stubSearch({});

    expect((await get('a'.repeat(300))).status).toBe(200);
    expect(fetchMock.mock.calls[0][0].searchParams.get('query')).toBe('a'.repeat(200));
  });

  it('returns 503 when TMDb is not set up', async () => {
    vi.stubEnv('TMDB_API_KEY', '');

    const response = await get('Heat');

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({
      error: 'Movie search is unavailable until TMDb is configured.',
    });
  });

  it('reports a failed movie search as an error, not as no match', async () => {
    fetchMock.mockResolvedValue(new Response('nope', { status: 401 }));

    expect((await get('Heat')).status).toBe(502);
  });
});
