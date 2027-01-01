import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mocks = vi.hoisted(() => ({
  authenticateApiRequest: vi.fn(), getMovieDetails: vi.fn(), readTheaterCheck: vi.fn(),
}));

vi.mock('../src/lib/supabase/server', () => ({ createServerSupabaseServiceRoleClient: () => ({}) }));
vi.mock('../src/lib/supabase/theater-checks', () => ({ readTheaterCheck: mocks.readTheaterCheck }));

vi.mock('../src/lib/auth/session', () => ({
  authenticateApiRequest: mocks.authenticateApiRequest,
}));
vi.mock('../src/lib/tmdb/client', async (load) => ({
  ...await load<object>(),
  getMovieDetails: mocks.getMovieDetails,
}));

import { GET } from '../src/app/api/showtimes/route';

const KEY = 'api-cinema-key-for-tests';
const fetchMock = vi.fn<(url: URL, init: RequestInit) => Promise<Response>>();

const paradiso = {
  id: 'fdg_1', name: 'Malco Paradiso', city: 'Memphis', timezone: 'America/Chicago',
  lat: 35.1151, lng: -89.8957, ticketingLink: 'https://go.api-cinema.com/c/fdg_1.abc',
};
const collierville = { ...paradiso, id: 'fdg_2', name: 'Malco Collierville', city: 'Collierville', lat: 35.0537, lng: -89.6867 };

const showtime = (id: string, time: string, extra = {}) => ({
  id, startsAt: `2026-12-26T${time}:00`, format: '2D', is3d: false, bookingLink: null, removedAt: null,
  cinema: paradiso, ...extra,
});
const page = (data: unknown[], total = data.length) => Response.json({ data, meta: { total } });

const get = (zip = '38117') => GET(
  new NextRequest(`http://localhost/api/showtimes?tmdb_id=1003596&zip=${zip}&date=2026-12-26`),
);

async function results(zip?: string) {
  const response = await get(zip);
  expect(response.status).toBe(200);
  return (await response.json()).sources;
}

describe('GET /api/showtimes with API Cinéma', () => {
  beforeEach(() => {
    // Noon in Memphis.
    vi.useFakeTimers({ now: new Date('2026-12-26T18:00:00Z'), toFake: ['Date'] });
    vi.stubEnv('AMC_API_KEY', '');
    vi.stubEnv('API_CINEMA_KEY', KEY);
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.authenticateApiRequest.mockResolvedValue({ applyAuthCookies: vi.fn() });
    mocks.readTheaterCheck.mockResolvedValue(null);
    mocks.getMovieDetails.mockResolvedValue({ title: 'A Movie', releaseDate: '2026-12-18', rawJson: {} });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    fetchMock.mockReset();
  });

  it.each([
    ['Auditorium 11', 'Auditorium 11'], ['11', '11'],
    [null, null], [undefined, null], ['', null], ['  ', null], [11, null],
  ])('gives the room %j as the auditorium %j', async (room, auditorium) => {
    fetchMock.mockResolvedValueOnce(page([showtime('p1', '15:00', { room })]));
    expect((await results())[0].theaters[0].showings[0].auditorium).toBe(auditorium);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('is not used with the placeholder key', async () => {
    vi.stubEnv('API_CINEMA_KEY', 'your-api-cinema-key');
    expect((await get()).status).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('gives each nearby theater’s showings, nearest first, in one cached request', async () => {
    fetchMock.mockResolvedValueOnce(page([
      showtime('c1', '13:00', { cinema: collierville }),
      showtime('p2', '19:00', {
        format: 'IMAX', is3d: true, bookingLink: 'https://go.api-cinema.com/s/st_1.abc',
        room: ' Auditorium  11 ',
      }),
      showtime('p1', '15:00'),
    ]));

    expect(await results()).toEqual([{
      source: 'api-cinema',
      status: 'ok',
      isPartial: false,
      theaters: [
        {
          id: 'api-cinema-fdg_1', name: 'Malco Paradiso', city: 'Memphis',
          distanceMiles: expect.closeTo(0.55, 1),
          ticketsUrl: 'https://go.api-cinema.com/c/fdg_1.abc',
          showings: [
            { id: 'api-cinema-p1', startsAt: '2026-12-26T15:00', format: null, auditorium: null, bookingUrl: null, soldOut: false },
            {
              id: 'api-cinema-p2', startsAt: '2026-12-26T19:00', format: 'IMAX 3D', soldOut: false,
              auditorium: 'Auditorium 11',
              bookingUrl: 'https://go.api-cinema.com/s/st_1.abc',
            },
          ],
        },
        expect.objectContaining({ name: 'Malco Collierville', distanceMiles: expect.closeTo(13.1, 0) }),
      ],
    }]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url.origin + url.pathname).toBe('https://api.api-cinema.com/v1/showtimes');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      country: 'US', date: '2026-12-26', limit: '50', offset: '0', tmdb_id: '1003596', zip_code: '38',
    });
    expect(url.href).not.toContain(KEY);
    expect(new Headers(init.headers).get('authorization')).toBe(`Bearer ${KEY}`);
    expect(init).toMatchObject({ next: { revalidate: 43_200 } });
  });

  it('leaves out showings nobody can go to and theaters far away', async () => {
    fetchMock.mockResolvedValueOnce(page([
      showtime('started', '11:55'),
      showtime('removed', '19:00', { removedAt: '2026-12-25T00:00:00Z' }),
      showtime('far', '19:00', { cinema: { ...paradiso, id: 'far', lat: 34.2278, lng: -88.7235 } }),
      showtime('unplaced', '19:00', { cinema: { ...paradiso, id: 'unplaced', lat: null } }),
      showtime('good', '12:05'),
    ]));

    const [{ nearestFarther, theaters }] = await results();
    expect(nearestFarther).toBeUndefined();
    expect(theaters).toHaveLength(1);
    expect(theaters[0].showings.map(({ id }: { id: string }) => id)).toEqual(['api-cinema-good']);
  });

  it('gives the nearest farther theater when none is nearby, with no further request', async () => {
    const tupelo = { ...paradiso, id: 'tupelo', name: 'Malco Tupelo', lat: 34.2278, lng: -88.7235 };
    const jonesboro = { ...paradiso, id: 'jonesboro', name: 'AMC Jonesboro', lat: 35.8423, lng: -90.7043 };
    vi.stubEnv('AMC_API_KEY', 'amc-key-for-tests');
    fetchMock.mockImplementation(async (url) => (
      url.origin === 'https://api.amctheatres.com'
        ? new Response('{}', { status: 500 })
        : page([showtime('t', '19:00', { cinema: tupelo }), showtime('j', '19:00', { cinema: jonesboro })])
    ));

    const [, other] = await results();
    expect(other.theaters).toEqual([]);
    // AMC is only asked about nearby theaters, so a farther one of theirs still counts.
    expect(other.nearestFarther).toMatchObject({
      name: 'AMC Jonesboro', distanceMiles: expect.closeTo(66, -1),
    });
    expect(fetchMock.mock.calls.filter(([url]) => url.origin === 'https://api.api-cinema.com')).toHaveLength(1);
  });

  it('leaves AMC theaters to AMC only when AMC is set up', async () => {
    const amc = { ...paradiso, id: 'amc', name: 'AMC Memphis 12' };
    const answer = async (url: URL) => (
      url.origin === 'https://api.amctheatres.com'
        ? new Response('{}', { status: 500 })
        : page([showtime('a', '19:00', { cinema: amc }), showtime('m', '19:00')])
    );
    const names = (theaters: { name: string }[]) => theaters.map(({ name }) => name).sort();

    fetchMock.mockImplementation(answer);
    expect(names((await results())[0].theaters)).toEqual(['AMC Memphis 12', 'Malco Paradiso']);

    vi.stubEnv('AMC_API_KEY', 'amc-key-for-tests');
    const [amcResult, other] = await results();
    // AMC failing does not hide the others.
    expect(amcResult).toMatchObject({ source: 'amc', status: 'unavailable' });
    expect(names(other.theaters)).toEqual(['Malco Paradiso']);
  });

  it('reads further pages of a busy day', async () => {
    fetchMock.mockImplementation(async (url) => page([showtime(url.searchParams.get('offset')!, '19:00')], 120));

    const [{ theaters }] = await results();
    expect(theaters[0].showings.map(({ id }: { id: string }) => id))
      .toEqual(['api-cinema-0', 'api-cinema-50', 'api-cinema-100']);
  });

  it('looks closer by when the area has too many showings', async () => {
    fetchMock.mockImplementation(async (url) => (
      url.searchParams.has('zip_code') ? page([showtime('wide', '19:00')], 401) : page([showtime('near', '19:00')])
    ));

    const [{ isPartial, theaters }] = await results();
    expect(isPartial).toBe(true);
    expect(theaters[0].showings[0].id).toBe('api-cinema-near');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][0].searchParams.get('radius_km')).toBe('10');
    expect(fetchMock.mock.calls[1][0].searchParams.get('near')).toMatch(/^35\.\d+,-89\.\d+$/);
  });

  it('never links anywhere but API Cinéma’s own redirect', async () => {
    fetchMock.mockResolvedValueOnce(page([showtime('1', '19:00', {
      bookingLink: 'javascript:alert(1)',
      cinema: { ...paradiso, ticketingLink: 'https://go.api-cinema.com.example.org/c/1' },
    })]));

    const [{ theaters }] = await results();
    expect(theaters[0].ticketsUrl).toBeNull();
    expect(theaters[0].showings[0].bookingUrl).toBeNull();
  });

  it('asks nothing for an unknown ZIP code', async () => {
    expect(await results('00000')).toEqual([{ source: 'api-cinema', status: 'unknown-area', theaters: [] }]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ['2027-01-03T23:59:59Z', '2027-01-04T00:00:00.000Z'],
    ['2027-01-04T00:00:00Z', '2027-01-11T00:00:00.000Z'],
  ])('with the weekly limit reached at %s, starts again at %s', async (now, resetsAt) => {
    vi.setSystemTime(new Date(now));
    fetchMock.mockResolvedValueOnce(
      Response.json({ error: { code: 'weekly_quota_exceeded' } }, { status: 429 }),
    );

    expect(await results()).toMatchObject([{ status: 'limit-reached', resetsAt }]);
  });

  it.each([
    ['weekly_quota_exceeded', 429, { status: 'limit-reached', resetsAt: '2026-12-28T00:00:00.000Z' }],
    ['rate_limited', 429, { status: 'busy' }],
    ['unauthorized', 401, { status: 'unavailable' }],
  ])('answers %s with a %i as %o, without logging the key', async (code, status, expected) => {
    fetchMock.mockResolvedValueOnce(Response.json({ error: { code } }, { status }));

    expect(await results()).toEqual([{ source: 'api-cinema', ...expected, theaters: [] }]);
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(KEY);
  });

  describe('a theater that lists the movie without a TMDb id', () => {
    const matched = { id: 'm1', title: 'A Movie', rawTitle: 'A Movie', tmdbId: 1003596 };
    const raw = { id: 'm2', title: 'A MOVIE', rawTitle: 'A MOVIE', tmdbId: null, durationMin: 105 };
    const tupelo = { ...paradiso, id: 'tupelo', name: 'Malco Tupelo', lat: 34.2278, lng: -88.7235 };

    function stub(movies: unknown[] | Response, byId: unknown[] = []) {
      fetchMock.mockImplementation(async (url) => {
        if (url.pathname === '/v1/movies') return movies instanceof Response ? movies : page(movies);

        return url.searchParams.has('movie_id')
          ? page([showtime('raw', '19:15', { cinema: collierville, movie: { id: url.searchParams.get('movie_id') } })])
          : page(byId);
      });
    }

    beforeEach(() => {
      mocks.readTheaterCheck.mockResolvedValue({
        checkedAt: '2026-12-24T06:00:00.000Z', playingTmdbIds: new Set([1003596]), unmatchedTitles: new Set(['amovie']),
      });
      mocks.getMovieDetails.mockResolvedValue({
        title: 'A Movie', releaseDate: '2026-12-18', rawJson: { runtime: 105 },
      });
    });

    it('is found by title, beside the theaters found by id', async () => {
      stub([matched, raw, { ...raw, id: 'm3', title: 'A Movie Too', rawTitle: null }], [showtime('p', '18:00')]);

      const [{ isUncertain, theaters }] = await results();
      expect(theaters.map(({ name }: { name: string }) => name)).toEqual(['Malco Paradiso', 'Malco Collierville']);
      expect(isUncertain).toBeUndefined();
      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(Object.fromEntries(fetchMock.mock.calls[2][0].searchParams)).toEqual({
        country: 'US', date: '2026-12-26', limit: '50', movie_id: 'm2', offset: '0', zip_code: '38',
      });
    });

    it.each([
      ['another movie with the title is playing', [matched, raw, { ...matched, id: 'm4', tmdbId: 13597 }], '2026-12-18'],
      ['the movie isn’t playing under its own id', [raw], '2026-12-18'],
      ['the movie is an old one', [matched, raw], '1986-06-27'],
    ])('is not taken for this movie when %s', async (_, movies, releaseDate) => {
      mocks.getMovieDetails.mockResolvedValue({ title: 'A Movie', releaseDate, rawJson: {} });
      stub(movies, [showtime('t', '19:00', { cinema: tupelo })]);

      expect((await results())[0]).toMatchObject({
        status: 'ok', theaters: [], isUncertain: true, nearestFarther: { name: 'Malco Tupelo' },
      });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it.each([
      ['the search has no such listing', [matched]],
      ['only its length is wrong', [matched, { ...raw, durationMin: 150 }]],
      ['it says nothing about itself, next to another movie',
        [matched, { ...raw, durationMin: null }, { ...raw, id: 'm5', year: 1986 }]],
    ])('is uncertain when %s', async (_, movies) => {
      stub(movies);
      expect((await results())[0]).toMatchObject({ isUncertain: true, status: 'ok', theaters: [] });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('is another movie with another year', async () => {
      stub([matched, { ...raw, year: 1986 }]);

      const [result] = await results();
      expect(result).toMatchObject({ status: 'ok', theaters: [] });
      expect(result.isUncertain).toBeUndefined();
    });

    it('is never passed off as no showtimes when the search by title fails', async () => {
      stub(new Response('{}', { status: 500 }));
      expect(await results()).toEqual([{ source: 'api-cinema', status: 'unavailable', theaters: [] }]);

      stub(new Response('{}', { status: 500 }), [showtime('p', '18:00')]);
      expect((await results())[0]).toMatchObject({ status: 'ok', theaters: [{ name: 'Malco Paradiso' }] });
    });
  });
});
