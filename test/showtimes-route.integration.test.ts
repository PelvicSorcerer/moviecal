import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const mocks = vi.hoisted(() => ({ authenticateApiRequest: vi.fn(), getMovieDetails: vi.fn() }));

vi.mock('../src/lib/auth/session', () => ({
  authenticateApiRequest: mocks.authenticateApiRequest,
}));
vi.mock('../src/lib/tmdb/client', async (load) => ({
  ...await load<object>(),
  getMovieDetails: mocks.getMovieDetails,
}));

import { GET } from '../src/app/api/showtimes/route';
import { TMDbRequestError } from '../src/lib/tmdb/client';

const applyAuthCookies = vi.fn();
const fetchMock = vi.fn<(url: URL, init: RequestInit) => Promise<Response>>();
const SEARCH = 'tmdb_id=1&zip=66062&date=2026-12-26';

const list = (name: string, items: unknown[]) => ({
  pageNumber: 1, pageSize: 100, count: items.length, _embedded: { [name]: items },
});

const theater = (id: number, distance: number, extra = {}) => ({
  distance,
  _embedded: {
    theatre: { id, longName: `AMC ${id}`, isClosed: false, location: { city: 'Olathe' }, ...extra },
  },
});

const showtime = (id: number, time: string, extra = {}) => ({
  id,
  movieId: 10,
  movieName: 'Heat Wave',
  showDateTimeLocal: `2026-12-26T${time}:00`,
  showDateTimeUtc: '2026-12-27T01:00:00Z',
  isSoldOut: false,
  isCanceled: false,
  purchaseUrl: `https://www.amctheatres.com/showtimes/${id}`,
  attributes: [],
  ...extra,
});

/** Answers AMC requests by path. A number is an error status. */
function stubAmc(answers: Record<string, unknown>) {
  const all: Record<string, unknown> = {
    '/v2/location-suggestions': list('suggestions', [{
      title: '66062',
      type: 'zipcode',
      _links: {
        'https://api.amctheatres.com/rels/v2/locations': {
          href: 'https://api.amctheatres.com/v2/locations?latitude=38.86&longitude=-94.77',
        },
      },
    }]),
    '/v2/locations': list('locations', [theater(7, 3.2)]),
    ...answers,
  };

  fetchMock.mockImplementation(async (url) => {
    const answer = all[url.pathname] ?? 404;
    return typeof answer === 'number'
      ? new Response('{}', { status: answer })
      : Response.json(answer);
  });
}

const get = (query = SEARCH) => GET(new NextRequest(`http://localhost/api/showtimes?${query}`));

async function amcResult(query = SEARCH) {
  const response = await get(query);
  expect(response.status).toBe(200);
  const { sources } = await response.json();
  expect(sources).toHaveLength(1);
  return sources[0];
}

const showingIds = (result: { theaters: { showings: { id: string }[] }[] }) =>
  result.theaters.flatMap(({ showings }) => showings.map(({ id }) => id));

describe('GET /api/showtimes', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-12-26T18:00:00Z'), toFake: ['Date'] });
    vi.stubEnv('AMC_API_KEY', 'amc-key-for-tests');
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.authenticateApiRequest.mockResolvedValue({ applyAuthCookies });
    mocks.getMovieDetails.mockResolvedValue({
      tmdbId: 1, title: 'Heat Wave', releaseDate: '2026-12-18', posterPath: null, overview: null,
      rawJson: { imdb_id: 'tt7654321' },
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    fetchMock.mockReset();
  });

  it('requires a signed-in user', async () => {
    mocks.authenticateApiRequest.mockResolvedValue(
      NextResponse.json({ error: 'Unauthorized.' }, { status: 401 }),
    );

    expect((await get()).status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    'zip=66062&date=2026-12-26',
    'tmdb_id=-1&zip=66062&date=2026-12-26',
    'tmdb_id=1&zip=6606&date=2026-12-26',
    'tmdb_id=1&zip=66062&date=2026-02-30',
  ])('rejects %j', async (query) => {
    expect((await get(query)).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(['', 'your-amc-api-key'])('is not available with the key %j', async (key) => {
    vi.stubEnv('AMC_API_KEY', key);

    expect((await get()).status).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('gives each nearby theater’s showings of the movie, nearest first', async () => {
    stubAmc({
      '/v2/locations': list('locations', [
        theater(8, 9), theater(7, 3.2), theater(9, 1, { isClosed: true }),
      ]),
      '/v2/theatres/7/showtimes/12-26-2026': list('showtimes', [
        showtime(2, '19:00', {
          attributes: [{ code: 'IMAX', name: 'IMAX at AMC' }, { code: 'RESERVED', name: 'Reserved Seating' }],
        }),
        showtime(1, '14:30', { isSoldOut: true }),
        showtime(3, '15:00', { movieName: 'Another Movie', movieId: 11 }),
      ]),
      '/v2/theatres/8/showtimes/12-26-2026': list('showtimes', [showtime(4, '20:00')]),
    });

    expect(await amcResult()).toEqual({
      source: 'amc',
      status: 'ok',
      theaters: [
        {
          id: 'amc-7', name: 'AMC 7', city: 'Olathe', distanceMiles: 3.2,
          showings: [
            { id: 'amc-1', startsAt: '2026-12-26T14:30', format: null, auditorium: null, bookingUrl: null, soldOut: true },
            {
              id: 'amc-2', startsAt: '2026-12-26T19:00', format: 'IMAX at AMC', auditorium: null, soldOut: false,
              bookingUrl: 'https://www.amctheatres.com/showtimes/2',
            },
          ],
        },
        expect.objectContaining({ id: 'amc-8' }),
      ],
    });
    expect(applyAuthCookies).toHaveBeenCalled();
  });

  it('sends the key only as a header, and only to AMC', async () => {
    stubAmc({});
    await amcResult();

    for (const [url, init] of fetchMock.mock.calls) {
      expect(url.origin).toBe('https://api.amctheatres.com');
      expect(url.href).not.toContain('amc-key-for-tests');
      expect(new Headers(init.headers).get('X-AMC-Vendor-Key')).toBe('amc-key-for-tests');
    }
  });

  it('leaves out showings nobody can go to', async () => {
    stubAmc({
      '/v2/theatres/7/showtimes/12-26-2026': list('showtimes', [
        showtime(1, '19:00', { isCanceled: true }),
        showtime(2, '19:00', { isEmbargoed: true }),
        showtime(3, '11:00', { showDateTimeUtc: '2026-12-26T17:00:00' }),
        showtime(4, '19:00'),
      ]),
    });

    expect(showingIds(await amcResult())).toEqual(['amc-4']);
  });

  it('matches by IMDb id before title', async () => {
    stubAmc({
      '/v2/movies/views/now-playing': list('movies', [
        { id: 20, imdbId: 'tt7654321' }, { id: 21, imdbId: 'tt0000001' },
      ]),
      '/v2/theatres/7/showtimes/12-26-2026': list('showtimes', [
        showtime(1, '17:00', { movieId: 20, movieName: 'Heat Wave: Fan Event' }),
        showtime(2, '18:00', { movieId: 21 }),
        showtime(3, '19:00', { movieId: 22, movieName: 'HEAT WAVE (2026)' }),
        showtime(4, '20:00', { movieId: 22, movieName: 'Heat Wave (1995)' }),
      ]),
    });

    expect(showingIds(await amcResult())).toEqual(['amc-1', 'amc-3']);
  });

  it('still matches by title when the movie list fails', async () => {
    stubAmc({
      '/v2/movies/views/now-playing': 500,
      '/v2/theatres/7/showtimes/12-26-2026': list('showtimes', [showtime(1, '19:00')]),
    });

    expect(showingIds(await amcResult())).toEqual(['amc-1']);
  });

  it('reads every page of a busy theater', async () => {
    stubAmc({});
    const answerRest = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url, init) => {
      if (url.pathname !== '/v2/theatres/7/showtimes/12-26-2026') return answerRest(url, init);
      const page = Number(url.searchParams.get('page-number'));
      return Response.json({ ...list('showtimes', [showtime(page, '19:00')]), count: 2 });
    });

    expect(showingIds(await amcResult())).toEqual(['amc-1', 'amc-2']);
  });

  it('never links anywhere but AMC', async () => {
    stubAmc({
      '/v2/theatres/7/showtimes/12-26-2026': list('showtimes', [
        showtime(1, '17:00', { purchaseUrl: 'https://amctheatres.com.example.org/1' }),
        showtime(2, '18:00', { purchaseUrl: 'javascript:alert(1)' }),
        showtime(3, '19:00', { purchaseUrl: 'http://www.amctheatres.com/3' }),
      ]),
    });
    const [{ showings }] = (await amcResult()).theaters;

    expect(showings.map(({ bookingUrl }: { bookingUrl: string | null }) => bookingUrl))
      .toEqual([null, null, 'https://www.amctheatres.com/3']);
  });

  it('says when the ZIP code is unknown', async () => {
    stubAmc({ '/v2/location-suggestions': list('suggestions', []) });

    expect(await amcResult()).toEqual({ source: 'amc', status: 'unknown-area', theaters: [] });
  });

  it.each([
    ['the key is refused', { '/v2/location-suggestions': 400 }],
    ['a theater’s times fail', { '/v2/theatres/7/showtimes/12-26-2026': 503 }],
  ])('reports AMC as unavailable when %s, without logging the key', async (_case, answers) => {
    stubAmc(answers);

    expect(await amcResult()).toEqual({ source: 'amc', status: 'unavailable', theaters: [] });
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('amc-key-for-tests');
  });

  it('tells a limit at AMC apart from an outage', async () => {
    fetchMock.mockImplementation(async () => new Response('{}', { status: 429 }));

    expect((await (await get()).json()).sources).toEqual([{ source: 'amc', status: 'busy', theaters: [] }]);
  });

  it('passes on that TMDb does not know the movie', async () => {
    mocks.getMovieDetails.mockRejectedValue(new TMDbRequestError('Movie not found.', 404));

    expect((await get()).status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
