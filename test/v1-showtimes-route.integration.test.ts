import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  authenticateApiRequest: vi.fn(),
  findAmcShowtimes: vi.fn(),
  findApiCinemaShowtimes: vi.fn(),
  getMovieDetails: vi.fn(),
  resolveAuthTokensWithClient: vi.fn(),
}));

vi.mock('../src/lib/auth/identity', () => ({
  resolveAuthTokensWithClient: mocks.resolveAuthTokensWithClient,
}));
vi.mock('../src/lib/auth/session', () => ({
  authenticateApiRequest: mocks.authenticateApiRequest,
}));
vi.mock('../src/lib/supabase/server', () => ({
  createServerSupabaseClient: vi.fn(() => ({})),
}));
vi.mock('../src/lib/tmdb/client', async (load) => ({
  ...await load<object>(),
  getMovieDetails: mocks.getMovieDetails,
}));
vi.mock('../src/lib/showtimes/amc', async (load) => ({
  ...await load<object>(),
  findAmcShowtimes: mocks.findAmcShowtimes,
}));
vi.mock('../src/lib/showtimes/api-cinema', async (load) => ({
  ...await load<object>(),
  findApiCinemaShowtimes: mocks.findApiCinemaShowtimes,
}));

import { GET as webGET } from '../src/app/api/showtimes/route';
import { GET } from '../src/app/api/v1/showtimes/route';
import { TMDbRequestError } from '../src/lib/tmdb/client';

const SEARCH = 'tmdb_id=1&zip=66062&date=2026-12-26';

const theater = {
  id: 'api-cinema-1', name: 'Malco Test', city: 'Olathe', distanceMiles: 4.1,
  showings: [{
    id: 's1', startsAt: '2026-12-26T19:00', format: null, auditorium: 'Auditorium 11', bookingUrl: null, soldOut: false,
  }],
};

const get = (query = SEARCH, token: string | null = 'valid-token') => GET(new Request(
  `https://moviecal.test/api/v1/showtimes?${query}`,
  { headers: token ? { authorization: `Bearer ${token}` } : {} },
));

const getWeb = () => webGET(new NextRequest(`https://moviecal.test/api/showtimes?${SEARCH}`));

const expectNoLookups = () => {
  expect(mocks.getMovieDetails).not.toHaveBeenCalled();
  expect(mocks.findAmcShowtimes).not.toHaveBeenCalled();
  expect(mocks.findApiCinemaShowtimes).not.toHaveBeenCalled();
};

describe('GET /api/v1/showtimes', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv('AMC_API_KEY', 'amc-key-for-tests');
    vi.stubEnv('API_CINEMA_KEY', 'cinema-key-for-tests');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.resolveAuthTokensWithClient.mockResolvedValue({ user: { id: 'user-1' } });
    mocks.authenticateApiRequest.mockResolvedValue({ applyAuthCookies() {} });
    mocks.getMovieDetails.mockResolvedValue({
      title: 'Heat Wave', releaseDate: '2026-12-18', rawJson: { imdb_id: 'tt7654321' },
    });
    mocks.findAmcShowtimes.mockResolvedValue({ status: 'ok', theaters: [] });
    mocks.findApiCinemaShowtimes.mockResolvedValue({ status: 'ok', theaters: [theater] });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('gives the website’s answer, with each source’s name, credit and the radius', async () => {
    const web = await (await getWeb()).json();
    const response = await get();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      radiusMiles: 30,
      sources: [
        { ...web.sources[0], name: 'AMC', credit: null },
        {
          ...web.sources[1],
          name: 'Other theater',
          credit: { name: 'API Cinéma', url: 'https://api-cinema.com' },
        },
      ],
    });
    // The same question to each source, so both routes hit the same cached answers.
    for (const find of [mocks.findAmcShowtimes, mocks.findApiCinemaShowtimes]) {
      expect(find.mock.calls[1]).toEqual(find.mock.calls[0]);
    }
  });

  it('passes on a failed source, a reached limit and a farther theater', async () => {
    mocks.findAmcShowtimes.mockRejectedValue(new Error('AMC answered with 500.'));
    mocks.findApiCinemaShowtimes.mockResolvedValue({
      status: 'ok', theaters: [], nearestFarther: theater,
    });

    expect((await (await get()).json()).sources).toEqual([
      expect.objectContaining({ source: 'amc', status: 'unavailable', theaters: [] }),
      expect.objectContaining({ source: 'api-cinema', nearestFarther: theater }),
    ]);

    const resetsAt = '2026-12-28T00:00:00.000Z';
    mocks.findApiCinemaShowtimes.mockResolvedValue({ status: 'limit-reached', resetsAt, theaters: [] });

    expect((await (await get()).json()).sources[1]).toMatchObject({ status: 'limit-reached', resetsAt });
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toMatch(/66062|valid-token/);
  });

  it('tells a TMDb limit apart from other failures', async () => {
    mocks.getMovieDetails.mockRejectedValue(new TMDbRequestError('Limited.', 503, 'rate_limited'));
    const response = await get();

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: 'Limited.', code: 'rate_limited' });
  });

  it.each([
    'zip=66062&date=2026-12-26',
    'tmdb_id=-1&zip=66062&date=2026-12-26',
    'tmdb_id=1&zip=6606&date=2026-12-26',
    'tmdb_id=1&zip=66062&date=2026-02-30',
  ])('rejects %j', async (query) => {
    expect((await get(query)).status).toBe(400);
    expectNoLookups();
  });

  it.each([null, 'expired-token'])('rejects the bearer %j, whatever the cookies say', async (token) => {
    mocks.resolveAuthTokensWithClient.mockResolvedValue({ user: null });

    const response = await get(SEARCH, token);

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: 'Unauthorized.' });
    expect(mocks.authenticateApiRequest).not.toHaveBeenCalled();
    expectNoLookups();
  });

  it('answers 503 with no source set up', async () => {
    vi.stubEnv('AMC_API_KEY', '');
    vi.stubEnv('API_CINEMA_KEY', '');

    const response = await get();

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: 'Showtimes are not set up.' });
    expectNoLookups();
  });

  it('passes on that TMDb does not know the movie', async () => {
    mocks.getMovieDetails.mockRejectedValue(new TMDbRequestError('Movie not found.', 404));

    expect((await get()).status).toBe(404);
  });
});
