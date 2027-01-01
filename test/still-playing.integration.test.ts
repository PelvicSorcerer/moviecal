import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const cache = vi.hoisted(() => new Map<string, string>());

/** Like the real one: an answer is stored as JSON, and an error isn't. */
vi.mock('next/cache', () => ({
  unstable_cache: (make: () => Promise<unknown>, key: string[]) => async () => {
    const stored = cache.get(key.join('|'));
    if (stored) return JSON.parse(stored);
    const made = await make();
    cache.set(key.join('|'), JSON.stringify(made));

    return made;
  },
}));

import { findStillPlaying, type MovieToFind, type TonightQuestion } from '../src/lib/showtimes/tonight';
import { findZipCoordinates } from '../src/lib/showtimes/zip-codes';

/** What still plays near a ZIP code, against a small database, API Cinéma and AMC. All invented. */

type Row = Record<string, unknown>;

const HOME = findZipCoordinates('72712')!;
/** 6 PM on a Wednesday in Bentonville. */
const NOW = new Date('2026-12-31T00:00:00.000Z');
const DATE = '2026-12-30';
const later = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);
/** One degree of latitude is 69.1 miles by the radius the app uses. */
const north = (miles: number) => ({ lat: HOME.latitude + miles / 69.1, lng: HOME.longitude });

let regions: Map<string, Row>;
let areaChecks: Row[];
let usCheck: Row | null;
/** Every movie playing in the US that a search by title can find. */
let listings: Row[];
let lookupsRow: Row | null;
let left: number;
/** Showings by the ZIP digits asked for, or `near`. A number stands for that many of movie 1. */
let showings: Record<string, Row[] | number>;
let intercept: (url: URL, count: number) => Response | undefined;
const fetchMock = vi.fn<(url: URL, init: RequestInit) => Promise<Response>>();

let nextId = 0;
const cinema = (extra: Row = {}) => ({
  id: 'malco', name: 'Malco Towne', city: 'Rogers', timezone: 'America/Chicago', postalCode: '72756',
  ticketingLink: 'https://go.api-cinema.com/c/malco', ...north(5), ...extra,
});
const show = (tmdbId: number | null, time: string, extra: Row = {}) => ({
  id: String(nextId += 1), startsAt: `${time.includes('T') ? time : `${DATE}T${time}`}:00`,
  movie: { title: 'A Movie', tmdbId }, cinema: cinema(), format: '2D', is3d: false, removedAt: null, ...extra,
});
const list = (region: string, ...zips: string[]) => ({
  read_at: '2026-12-20T00:00:00.000Z', region,
  theaters: zips.length > 0 ? zips.map((zip) => ({ ...HOME, zip })) : [{ latitude: 0, longitude: 0, zip: `${region}999` }],
});
const movie = (tmdbId: number, extra: Partial<MovieToFind> = {}): MovieToFind => ({
  releaseDate: '2026-12-18', runtime: 105, theaterStatus: 'playing', title: `Movie ${tmdbId}`, tmdbId, ...extra,
});
const movies = (...ids: number[]): MovieToFind[] => ids.map((tmdbId) => movie(tmdbId));
/** What `/v1/movies` gives for a title. */
const listing = (id: string, tmdbId: number | null, title: string, extra: Row = {}) => ({
  id, rawTitle: title.toUpperCase(), title, tmdbId, ...extra,
});
/** A showing the source has no TMDb id for. */
const withoutId = (movieId: string, title: string, time: string, extra: Row = {}) =>
  show(null, time, { movie: { id: movieId, title, tmdbId: null }, ...extra });

const client = {
  from: (table: string) => ({
    select: () => ({
      maybeSingle: async () => ({ data: usCheck, error: null }),
      gte: (_column: string, from: string) => ({
        maybeSingle: async () => ({ data: lookupsRow && (lookupsRow.read_at as string) >= from ? lookupsRow : null, error: null }),
      }),
      in: async (_column: string, wanted: string[]) => ({
        data: [...regions.values()].filter(({ region }) => wanted.includes(region as string)), error: null,
      }),
      or: async () => ({ data: areaChecks, error: null }),
    }),
    upsert: async (row: Row) => {
      if (table === 'showtimes_lookups') lookupsRow = row;
      else regions.set(row.region as string, row);

      return { error: null };
    },
  }),
};

function answer(url: URL): Response {
  const special = intercept(url, fetchMock.mock.calls.length);
  if (special) return special;

  left -= 1;
  const params = url.searchParams;
  const zip = params.get('zip_code') ?? 'near';
  const tmdbId = params.get('tmdb_id');
  const size = Number(params.get('limit'));
  const offset = Number(params.get('offset'));
  const found = url.pathname === '/v1/cinemas'
    ? [{ ...cinema(), lat: 0, postalCode: `${zip}999` }]
    : url.pathname === '/v1/movies' ? listings
    : showings[params.has('movie_id') ? `${zip}/${params.get('movie_id')}` : tmdbId ? `${zip}/${tmdbId}` : zip] ?? [];
  const rows = typeof found === 'number'
    ? Array.from({ length: found }, () => show(tmdbId ? Number(tmdbId) : 1, '20:00')) : found;

  return Response.json(
    { data: rows.slice(offset, offset + size), meta: { limit: size, total: rows.length } },
    { headers: { 'x-weekly-quota-remaining': String(left) } },
  );
}

/** Also checks what holds for every answer. */
async function ask(question: Partial<TonightQuestion> = {}) {
  fetchMock.mockClear();
  const now = question.now ?? NOW;
  const result = await findStillPlaying({ ...client } as never, { date: DATE, movies: movies(1, 2), now, zip: '72712', ...question });

  for (const { theaters } of result.status === 'found' ? result.movies : []) {
    expect(theaters.length).toBeGreaterThan(0);
    for (const theater of theaters) {
      expect(theater.distanceMiles).toBeLessThanOrEqual(30);
      expect(theater.showings.length).toBeGreaterThan(0);
      for (const showing of theater.showings) {
        expect(Date.parse(showing.startsAtMoment) - now.getTime()).toBeGreaterThanOrEqual(15 * 60_000);
      }
    }
  }

  return result;
}

const asked = () => fetchMock.mock.calls.map(([url]) => {
  const params = url.searchParams;

  return [url.pathname.slice(4), params.has('q') ? null : params.get('zip_code') ?? 'near', params.get('q') ?? params.get('movie_id') ?? params.get('tmdb_id')].filter(Boolean).join(' ');
});
const foundIds = (result: Awaited<ReturnType<typeof ask>>) =>
  (result.status === 'found' ? result.movies.map(({ tmdbId }) => tmdbId) : result.status);
const times = (result: Awaited<ReturnType<typeof ask>>) => (result.status === 'found'
  ? result.movies.flatMap(({ theaters }) => theaters.flatMap((theater) => theater.showings.map(({ startsAt }) => startsAt.slice(11))))
  : result.status);

describe('findStillPlaying', () => {
  beforeEach(() => {
    vi.stubEnv('API_CINEMA_KEY', 'api-cinema-key-for-tests');
    vi.stubEnv('AMC_API_KEY', '');
    vi.stubGlobal('fetch', fetchMock.mockImplementation(async (url) => answer(url)));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'info').mockImplementation(() => {});
    cache.clear();
    regions = new Map([list('64'), list('65'), list('72', '72756'), list('74')].map((row) => [row.region, row]));
    areaChecks = [];
    usCheck = { checked_at: '2026-12-28T06:00:00.000Z', playing_tmdb_ids: [], unmatched_titles: [] };
    listings = [];
    lookupsRow = { left_this_week: 60, read_at: '2026-12-30T12:00:00.000Z' };
    left = 60;
    showings = { 727: [show(1, '19:00'), show(2, '20:30')] };
    intercept = () => undefined;
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    fetchMock.mockReset();
  });

  describe('which showings count', () => {
    it('gives each movie’s theaters and times, in the order asked', async () => {
      showings[727] = [
        show(1, '21:00', { format: 'IMAX', bookingLink: 'https://go.api-cinema.com/s/1' }),
        show(1, '19:00'),
        show(1, '20:00', { cinema: cinema({ id: 'sky', name: 'Skylight', ...north(2) }) }),
        show(2, '20:30'),
      ];
      const result = await ask({ movies: movies(2, 3, 1) });

      expect(foundIds(result)).toEqual([2, 1]);
      expect(result).toMatchObject({ lookups: 1, notChecked: [], status: 'found' });
      expect(result.status === 'found' && result.movies[1]).toEqual({
        tmdbId: 1,
        theaters: [
          expect.objectContaining({ name: 'Skylight', distanceMiles: expect.closeTo(2, 1) }),
          {
            city: 'Rogers', distanceMiles: expect.closeTo(5, 1), id: 'api-cinema-malco', name: 'Malco Towne',
            source: 'api-cinema', ticketsUrl: 'https://go.api-cinema.com/c/malco',
            showings: [
              expect.objectContaining({ startsAt: `${DATE}T19:00`, startsAtMoment: '2026-12-31T01:00:00.000Z' }),
              {
                auditorium: null, bookingUrl: 'https://go.api-cinema.com/s/1', format: 'IMAX', id: expect.stringMatching(/^api-cinema-/),
                soldOut: false, startsAt: `${DATE}T21:00`, startsAtMoment: '2026-12-31T03:00:00.000Z',
              },
            ],
          },
        ],
      });
    });

    it('needs 15 minutes, on the theater’s own clock', async () => {
      showings[727] = [
        show(1, '18:14'), show(1, '18:15'),
        // 6:10 PM there is 5:10 PM here, and 7:10 PM on a clock an hour ahead is 6:10 PM here.
        show(2, '19:10', { cinema: cinema({ id: 'east', timezone: 'America/New_York' }) }),
        show(2, '19:20', { cinema: cinema({ id: 'east', timezone: 'America/New_York' }) }),
        show(2, '17:20', { cinema: cinema({ id: 'west', timezone: 'America/Denver' }) }),
      ];
      expect(times(await ask())).toEqual(['18:15', '19:20', '17:20']);
    });

    it('leaves out other titles, removed showings and theaters it can’t place', async () => {
      showings[727] = [
        show(null, '20:00'),
        show(1, '20:00', { removedAt: '2026-12-30T10:00:00Z' }),
        show(1, '20:10', { cinema: cinema({ timezone: null }) }),
        show(1, '20:20', { cinema: cinema({ id: 'nowhere', timezone: 'Nowhere/Else' }) }),
        show(1, '20:30', { cinema: cinema({ lat: null }) }),
      ];
      expect(await ask()).toEqual({ lookups: 1, movies: [], notChecked: [], status: 'found' });
    });

    it('goes by the theater’s own place: 31 miles is too far, and across an area’s edge is not', async () => {
      regions.set('72', list('72', '72756', '72830'));
      showings = {
        727: [show(1, '20:00', { cinema: cinema(north(31)) })],
        728: [show(2, '20:00', { cinema: cinema({ postalCode: '72830', ...north(29) }) })],
      };
      expect(foundIds(await ask())).toEqual([2]);
      expect(asked()).toEqual(['showtimes 727', 'showtimes 728']);
    });

    it('reads after midnight as the new day', async () => {
      const midnight = new Date('2026-12-31T06:05:00.000Z');
      showings[727] = [show(1, '2026-12-31T00:10'), show(1, '2026-12-31T00:30'), show(2, '2026-12-31T19:00')];
      expect(times(await ask({ date: '2026-12-31', now: midnight }))).toEqual(['00:30', '19:00']);
      expect(fetchMock.mock.calls[0][0].searchParams.get('from')).toBe('2026-12-31T00:00');
      expect(fetchMock.mock.calls[0][0].searchParams.get('to')).toBe('2026-12-31T23:59');

      // The evening before is over.
      expect(await ask({ now: later(8 * 60) })).toEqual({ lookups: 0, movies: [], notChecked: [], status: 'found' });
    });

    it('asks from before any clock around can be', async () => {
      await ask();
      // 6 PM here, less an hour and the 17 minutes the sun is behind.
      expect(fetchMock.mock.calls[0][0].searchParams.get('from')).toBe(`${DATE}T16:43`);
    });
  });

  describe('a movie that theaters list without a TMDb id', () => {
    const own = listing('m1', 1, 'Movie 1');
    const raw = listing('m2', null, 'Movie 1', { durationMin: 110 });

    beforeEach(() => {
      showings[727] = [withoutId('m2', 'MOVIE 1', '19:00'), withoutId('m2', 'Movie 1', '21:00'), show(2, '20:30')];
      listings = [own, raw, listing('m9', null, 'Movie 1 Again')];
    });

    it('is found by one lookup of its title, with its times, and kept', async () => {
      const result = await ask({ movies: movies(1, 2, 3) });
      expect(foundIds(result)).toEqual([1, 2]);
      expect(result).toMatchObject({ lookups: 2, notChecked: [], status: 'found' });
      expect(times(result)).toEqual(['19:00', '21:00', '20:30']);
      expect(JSON.stringify(result)).not.toContain('unmatched');
      expect(asked()).toEqual(['showtimes 727', 'movies Movie 1']);

      expect(await ask()).toMatchObject({ lookups: 0, movies: [{ tmdbId: 1 }, { tmdbId: 2 }] });
    });

    it('costs no lookup when it is found by id too, or has nothing to come nearby', async () => {
      showings[727] = [
        withoutId('m2', 'Movie 1', '19:00'), show(1, '20:00'),
        withoutId('m3', 'Movie 2', '18:05'), withoutId('m3', 'Movie 2', '20:00', { cinema: cinema({ id: 'far', ...north(31) }) }),
      ];
      expect(await ask()).toMatchObject({ lookups: 1, movies: [{ tmdbId: 1 }], notChecked: [] });
    });

    it.each([
      ['another movie with the title is playing', () => [own, raw, listing('m4', 77, 'Movie 1')]],
      ['the movie isn’t playing under its own id', () => [raw]],
      ['only its length is wrong', () => [own, { ...raw, durationMin: 150 }]],
      ['the search has no such listing', () => [own]],
      ['the search has other listings than the theater', () => [own, { ...raw, id: 'm5' }]],
      ['it says nothing about itself, next to another movie', () =>
        [own, { ...raw, durationMin: null }, { ...raw, id: 'm5', year: 1986 }]],
    ])('is never offered, nor ruled out, when %s', async (_name, found) => {
      listings = found();
      expect(await ask()).toMatchObject({ movies: [{ tmdbId: 2 }], notChecked: [1], status: 'found' });
      expect(await ask({ movies: movies(1) })).toEqual({ lookups: 0, status: 'unavailable' });
    });

    it('is another movie when the year is wrong, and that is certain', async () => {
      listings = [own, { ...raw, year: 1986 }];
      expect(await ask({ movies: movies(1) })).toEqual({ lookups: 2, movies: [], notChecked: [], status: 'found' });
    });

    it('isn’t looked up for an old movie, which its title can’t tell', async () => {
      expect(await ask({ movies: [movie(1, { releaseDate: '1986-06-27' }), movie(2)] }))
        .toMatchObject({ lookups: 1, movies: [{ tmdbId: 2 }], notChecked: [1] });
    });

    it('is not checked when the lookup fails, which keeps the others and nothing else', async () => {
      const failing = (url: URL) => (url.pathname === '/v1/movies' ? new Response('', { status: 500 }) : undefined);
      intercept = failing;
      expect(await ask()).toMatchObject({ lookups: 2, movies: [{ tmdbId: 2 }], notChecked: [1] });
      expect(await ask({ movies: movies(1) })).toEqual({ lookups: 1, status: 'unavailable' });
      intercept = () => undefined;
      expect(foundIds(await ask({ movies: movies(1) }))).toEqual([1]);
    });

    it('stays within the daily limit and the week’s last 10', async () => {
      const mayStart = vi.fn(async () => true);
      expect(await ask({ mayStart })).toMatchObject({ lookups: 2 });
      expect(mayStart).toHaveBeenCalledTimes(1);

      cache.forEach((_answer, key) => { if (key.includes('title')) cache.delete(key); });
      expect(await ask({ mayStart: async () => false })).toMatchObject({ lookups: 0, movies: [{ tmdbId: 2 }], notChecked: [1] });
      expect(await ask({ mayStart: async () => false, movies: movies(1) })).toEqual({ lookups: 0, status: 'too-many-lookups' });
      lookupsRow = { left_this_week: 10, read_at: '2026-12-30T12:00:00.000Z' };
      expect(await ask({ movies: movies(1) })).toMatchObject({ lookups: 0, status: 'limit-reached' });
    });

    it('is one of at most three titles looked up at a time', async () => {
      const ids = [1, 2, 3, 4, 5];
      showings[727] = ids.map((id) => withoutId(`raw${id}`, `Movie ${id}`, '20:00'));
      listings = ids.flatMap((id) => [listing(`own${id}`, id, `Movie ${id}`), listing(`raw${id}`, null, `Movie ${id}`)]);
      expect(await ask({ movies: movies(...ids) })).toMatchObject({
        lookups: 4, movies: [{ tmdbId: 1 }, { tmdbId: 2 }, { tmdbId: 3 }], notChecked: [4, 5],
      });
      // The next question goes on from there.
      const next = await ask({ movies: movies(...ids) });
      expect(next).toMatchObject({ lookups: 2, notChecked: [] });
      expect(foundIds(next)).toEqual(ids);
    });
  });

  describe('keeping answers', () => {
    it('makes no second lookup for 12 hours, also for other movies and a neighbor', async () => {
      await ask({ now: later(-6 * 60), movies: movies(1) });
      expect(asked()).toEqual(['showtimes 727']);

      // Read before noon UTC's change of period, used after it.
      expect(await ask({ movies: movies(2), zip: '72756' })).toMatchObject({ lookups: 0, status: 'found' });
      expect(fetchMock).not.toHaveBeenCalled();

      // What has started since is left out.
      expect(foundIds(await ask({ now: later(60) }))).toEqual([2]);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('asks again after 12 hours', async () => {
      const noon = later(-12 * 60);
      await ask({ now: noon });
      await ask({ now: NOW });
      expect(asked()).toEqual(['showtimes 727']);
    });

    it('reads a region that is missing or a month old, and stores it', async () => {
      regions.delete('64');
      regions.set('65', { ...list('65'), read_at: '2026-11-20T00:00:00.000Z' });
      expect(await ask()).toMatchObject({ lookups: 3, status: 'found' });
      expect(asked()).toEqual(['cinemas 64', 'cinemas 65', 'showtimes 727']);
      expect(regions.get('64')).toMatchObject({ read_at: NOW.toISOString() });
    });

    it('stores how many lookups are left', async () => {
      await ask();
      expect(lookupsRow).toEqual({ id: true, left_this_week: 59, read_at: NOW.toISOString() });
    });
  });

  describe('when it can’t tell', () => {
    it('knows an unknown ZIP code, a missing key and an empty question', async () => {
      expect(await ask({ zip: '00000' })).toEqual({ lookups: 0, status: 'unknown-zip' });
      expect(await ask({ movies: [] })).toMatchObject({ movies: [], status: 'found' });
      vi.stubEnv('API_CINEMA_KEY', '');
      expect(await ask()).toEqual({ lookups: 0, status: 'unavailable' });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it.each([
      ['a server error', () => new Response('', { status: 500 }), 'unavailable'],
      ['a missing length', () => Response.json({ data: [], meta: {} }), 'unavailable'],
      ['a short page', () => Response.json({ data: [show(1, '20:00')], meta: { total: 2 } }), 'unavailable'],
      ['too many requests a minute', () => Response.json({}, { status: 429 }), 'busy'],
    ])('never reads %s as nothing playing, and keeps nothing', async (_name, respond, status) => {
      intercept = respond;
      expect(await ask()).toEqual({ lookups: 1, status });
      intercept = () => undefined;
      expect(foundIds(await ask())).toEqual([1, 2]);
    });

    it('gives nothing of an area whose second page fails', async () => {
      showings[727] = 60;
      intercept = (_url, count) => (count === 2 ? new Response('', { status: 500 }) : undefined);
      expect(await ask()).toEqual({ lookups: 2, status: 'unavailable' });
    });

    it('says when the weekly limit starts over', async () => {
      intercept = () => Response.json({ error: { code: 'weekly_quota_exceeded' } }, { status: 429 });
      expect(await ask()).toEqual({ lookups: 1, resetsAt: '2027-01-04T00:00:00.000Z', status: 'limit-reached' });
      expect(lookupsRow).toMatchObject({ left_this_week: 0 });
      expect(await ask()).toMatchObject({ lookups: 0, status: 'limit-reached' });
    });

    it('is unavailable when the database can’t be read', async () => {
      const broken = { from: () => { throw new Error('down'); } };
      expect(await findStillPlaying(broken as never, { date: DATE, movies: movies(1), now: NOW, zip: '72712' }))
        .toEqual({ lookups: 0, status: 'unavailable' });
    });

    it('doesn’t take a region without theaters as one where nothing plays', async () => {
      regions.set('65', { ...list('65'), theaters: [] });
      expect(await ask({ movies: movies(3) })).toEqual({ lookups: 1, status: 'unavailable' });
      expect(await ask({ movies: movies(1, 3) })).toMatchObject({ notChecked: [3], status: 'found' });
    });
  });

  describe('someone’s daily limit', () => {
    it('is asked once, before the first lookup, and not when kept answers are enough', async () => {
      const mayStart = vi.fn(async () => { expect(fetchMock).not.toHaveBeenCalled(); return true; });
      regions.delete('64');
      showings[727] = 60;
      expect(await ask({ mayStart })).toMatchObject({ lookups: 3, status: 'found' });
      expect(await ask({ mayStart, movies: movies(3) })).toMatchObject({ lookups: 0, status: 'found' });
      expect(mayStart).toHaveBeenCalledTimes(1);
    });

    it('stops a search without a lookup, unless kept answers are enough', async () => {
      const mayStart = vi.fn(async () => false);
      expect(await ask({ mayStart })).toEqual({ lookups: 0, status: 'too-many-lookups' });
      expect(fetchMock).not.toHaveBeenCalled();
      await ask();
      expect(foundIds(await ask({ mayStart }))).toEqual([1, 2]);
    });

    it('isn’t touched when the week has no lookups for it', async () => {
      const mayStart = vi.fn(async () => true);
      lookupsRow = { left_this_week: 10, read_at: '2026-12-30T12:00:00.000Z' };
      expect(await ask({ mayStart })).toMatchObject({ lookups: 0, status: 'limit-reached' });
      expect(mayStart).not.toHaveBeenCalled();
    });

    it('also covers asking movie by movie, and looks nothing up when it can’t be counted', async () => {
      areaChecks = [{ area: '727', checked_at: '2026-12-29T00:00:00.000Z', showings_on: '2026-12-30', theaters: null }];
      showings['72/1'] = [show(1, '19:00')];
      const mayStart = vi.fn(async () => true);
      expect(await ask({ mayStart })).toMatchObject({ lookups: 2, status: 'found' });
      expect(mayStart).toHaveBeenCalledTimes(1);
      cache.clear();
      expect(await ask({ mayStart: async () => { throw new Error('down'); } }))
        .toEqual({ lookups: 0, status: 'unavailable' });
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe('the week’s last 10 lookups', () => {
    it('are never taken', async () => {
      lookupsRow = { left_this_week: 10, read_at: '2026-12-30T12:00:00.000Z' };
      expect(await ask()).toEqual({ lookups: 0, resetsAt: '2027-01-04T00:00:00.000Z', status: 'limit-reached' });

      // 11 are enough for one page, not for two.
      lookupsRow = { left_this_week: 11, read_at: '2026-12-30T12:00:00.000Z' };
      left = 11;
      expect(await ask()).toMatchObject({ lookups: 1, status: 'found' });
      expect(left).toBe(10);
      cache.clear();
      showings[727] = 60;
      lookupsRow = { left_this_week: 11, read_at: '2026-12-30T12:00:00.000Z' };
      left = 11;
      expect(await ask()).toMatchObject({ lookups: 1, status: 'limit-reached' });
      expect(left).toBe(10);
    });

    it('stop the search movie by movie too, which gives what it has', async () => {
      areaChecks = [{ area: '727', checked_at: '2026-12-28T06:00:00.000Z', showings_on: '2026-12-29', theaters: null }];
      showings = { '72/1': [show(1, '20:00')], '72/2': [show(2, '20:00')] };
      lookupsRow = { left_this_week: 11, read_at: '2026-12-30T12:00:00.000Z' };
      left = 11;
      expect(await ask()).toMatchObject({ lookups: 1, movies: [{ tmdbId: 1 }], notChecked: [2], status: 'found' });
      expect(left).toBe(10);
    });
  });

  describe('in a big metro', () => {
    beforeEach(() => {
      showings = { 727: 501, '72/1': [show(1, '20:00')], '72/2': [show(2, '21:00')] };
    });

    it('gives up the area after its first page, asks for each movie, and remembers both', async () => {
      expect(foundIds(await ask({ movies: movies(1, 2) }))).toEqual([1, 2]);
      expect(asked()).toEqual(['showtimes 727', 'showtimes 72 1', 'showtimes 72 2']);
      expect(foundIds(await ask({ movies: movies(2, 1) }))).toEqual([2, 1]);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('counts the areas around together', async () => {
      regions.set('72', list('72', '72756', '72830'));
      showings = { ...showings, 727: 300, 728: 300 };
      await ask({ movies: movies(1) });
      expect(asked()).toEqual(['showtimes 727', 'showtimes 728', 'showtimes 72 1']);
    });

    it('only asks for movies that can be playing', async () => {
      await ask({ movies: [
        movie(1, { theaterStatus: 'left' }), movie(3, { theaterStatus: 'upcoming' }), movie(2, { theaterStatus: 'unknown' }),
      ] });
      expect(asked()).toEqual(['showtimes 727', 'showtimes 72 2']);
    });

    it('stops at eight found', async () => {
      const ids = Array.from({ length: 10 }, (_, index) => index + 1);
      for (const id of ids) showings[`72/${id}`] = [show(id, '20:00')];
      expect(await ask({ movies: movies(...ids) })).toMatchObject({ lookups: 9, notChecked: [9, 10] });
    });

    it('stops at 16 lookups, and doesn’t call that nothing', async () => {
      const ids = Array.from({ length: 20 }, (_, index) => index + 11);
      expect(await ask({ movies: movies(...ids) })).toEqual({ lookups: 17, status: 'unavailable' });
      showings['72/11'] = [show(11, '20:00')];
      cache.clear();
      expect(await ask({ movies: movies(...ids) })).toMatchObject({ lookups: 17, movies: [{ tmdbId: 11 }], notChecked: [27, 28, 29, 30] });
    });

    it('looks close by for a movie with too many showings', async () => {
      showings = { ...showings, '72/1': 401, 'near/1': 60, '72/2': 401, 'near/2': [] };
      expect(await ask()).toMatchObject({ movies: [{ tmdbId: 1 }], notChecked: [2], status: 'found' });
      expect(asked()).toEqual([
        'showtimes 727', 'showtimes 72 1', 'showtimes near 1', 'showtimes near 1', 'showtimes 72 2', 'showtimes near 2',
      ]);
    });

    it('keeps what it confirmed before a failure', async () => {
      intercept = (url) => (url.searchParams.get('tmdb_id') === '2' ? new Response('', { status: 500 }) : undefined);
      expect(await ask()).toMatchObject({ movies: [{ tmdbId: 1 }], notChecked: [2], status: 'found' });
      expect(await ask({ movies: movies(2, 1) })).toMatchObject({ status: 'unavailable' });
    });

    it('isn’t certain when there are theaters across the region’s edge', async () => {
      regions.set('64', list('64', '64831'));
      expect(await ask({ movies: movies(5) })).toEqual({ lookups: 3, status: 'unavailable' });
      expect(await ask({ movies: movies(5, 1) })).toMatchObject({ movies: [{ tmdbId: 1 }], notChecked: [5], status: 'found' });
    });

    describe('with a title that the US check has without an id', () => {
      beforeEach(() => {
        usCheck = { checked_at: '2026-12-28T06:00:00.000Z', playing_tmdb_ids: [5], unmatched_titles: ['movie5'] };
        listings = [listing('own5', 5, 'Movie 5'), listing('raw5', null, 'Movie 5')];
        showings['72/raw5'] = [withoutId('raw5', 'Movie 5', '20:00')];
      });

      it('looks the title up after the others, and then the showings', async () => {
        const result = await ask({ movies: movies(5, 1) });
        expect(foundIds(result)).toEqual([5, 1]);
        expect(asked()).toEqual(['showtimes 727', 'showtimes 72 5', 'showtimes 72 1', 'movies Movie 5', 'showtimes 72 raw5']);
        expect(await ask({ movies: movies(5, 1) })).toMatchObject({ lookups: 0, movies: [{ tmdbId: 5 }, { tmdbId: 1 }] });
      });

      it('is certain that it doesn’t play once its showings were read', async () => {
        showings['72/raw5'] = [];
        expect(await ask({ movies: movies(5) })).toEqual({ lookups: 4, movies: [], notChecked: [], status: 'found' });
      });

      it('can’t tell when the title can be another movie’s, or its lookup fails', async () => {
        listings.push(listing('m4', 77, 'Movie 5'));
        expect(await ask({ movies: movies(5, 1) })).toMatchObject({ lookups: 4, movies: [{ tmdbId: 1 }], notChecked: [5] });
        cache.clear();
        intercept = (url) => (url.pathname === '/v1/movies' ? new Response('', { status: 500 }) : undefined);
        expect(await ask({ movies: movies(5, 1) })).toMatchObject({ movies: [{ tmdbId: 1 }], notChecked: [5] });
      });

      it('stays within the 16 lookups', async () => {
        const ids = Array.from({ length: 16 }, (_, index) => index + 5);
        expect(await ask({ movies: movies(...ids) })).toEqual({ lookups: 17, status: 'unavailable' });
        expect(asked()).not.toContain('movies Movie 5');
      });
    });

    it.each([null, '2026-12-20T06:00:00.000Z'])('isn’t certain when the US check is from %s', async (checkedAt) => {
      usCheck = checkedAt === null ? null : { checked_at: checkedAt, playing_tmdb_ids: [], unmatched_titles: [] };
      expect(await ask({ movies: movies(5, 1) })).toMatchObject({ movies: [{ tmdbId: 1 }], notChecked: [5] });
    });

    it('is certain when every movie was asked about', async () => {
      expect(await ask({ movies: movies(5) })).toEqual({ lookups: 2, movies: [], notChecked: [], status: 'found' });
    });
  });

  describe('with AMC’s own times', () => {
    const amcShow = (movieId: number, time: string, extra: Row = {}) => ({
      id: movieId, movieId, movieName: 'A Movie', showDateTimeLocal: `${DATE}T${time}:00`,
      showDateTimeUtc: new Date(Date.parse(`${DATE}T${time}:00Z`) + 6 * 3_600_000).toISOString(), ...extra,
    });
    let amcShows: Row[];
    const listed = (rows: Row[]) => Response.json({ count: rows.length, _embedded: { rows } });
    const withImdb: MovieToFind[] = [movie(1, { imdbId: 'tt0000001' }), movie(2, { imdbId: 'tt0000002' })];

    beforeEach(() => {
      vi.stubEnv('AMC_API_KEY', 'amc-key-for-tests');
      const amcCinema = cinema({ id: 'amc', name: 'AMC Fiesta' });
      showings[727] = [show(1, '20:00', { cinema: amcCinema }), show(1, '20:05'), show(2, '20:00', { cinema: amcCinema })];
      amcShows = [amcShow(7, '20:40')];
      intercept = (url) => {
        if (url.hostname !== 'api.amctheatres.com') return undefined;
        if (url.pathname.includes('location-suggestions')) {
          return listed([{ type: 'ZipCode', title: '72712', _links: { a: { href: '/x?latitude=36&longitude=-94' } } }]);
        }
        if (url.pathname.includes('/views/')) return listed([{ id: 7, imdbId: 'tt0000001' }]);
        if (url.pathname === '/v2/locations') {
          return listed([{ distance: 20, _embedded: { theatre: { id: 9, longName: 'AMC Fiesta Square' } } }]);
        }

        return listed(amcShows);
      };
    });

    it('takes them for AMC theaters, where AMC knows the movie by IMDb id', async () => {
      const result = await ask({ movies: withImdb });
      expect(times(result)).toEqual(['20:05', '20:40', '20:00']);
      expect(result).toMatchObject({ lookups: 1, movies: [
        { theaters: [{ source: 'api-cinema' }, { name: 'AMC Fiesta Square', source: 'amc', showings: [{ startsAtMoment: '2026-12-31T02:40:00.000Z' }] }] },
        { theaters: [{ name: 'AMC Fiesta', source: 'api-cinema' }] },
      ] });
    });

    it('leaves out sold out, canceled, same-named and next-day ones', async () => {
      amcShows = [amcShow(7, '20:40', { isSoldOut: true }), amcShow(7, '21:00', { isCanceled: true }), amcShow(8, '21:20'),
        amcShow(7, '23:00', { showDateTimeLocal: '2026-12-31T00:30:00' })];
      showings[727] = [show(1, '20:00', { cinema: cinema({ id: 'amc', name: 'AMC Fiesta' }) })];
      expect(await ask({ movies: withImdb })).toMatchObject({ movies: [], status: 'found' });
    });

    it('goes by the source’s when AMC fails', async () => {
      const answerAmc = intercept;
      intercept = (url, count) => (url.pathname === '/v2/locations' ? new Response('', { status: 403 }) : answerAmc(url, count));
      expect(times(await ask({ movies: withImdb }))).toEqual(['20:00', '20:05', '20:00']);
    });
  });

  it('logs the lookups, and no place or movie', async () => {
    await ask();
    intercept = () => new Response('', { status: 500 });
    cache.clear();
    await ask();
    const logged = JSON.stringify([vi.mocked(console.info).mock.calls, vi.mocked(console.error).mock.calls]);
    expect(logged).toContain('1 lookup(s)');
    expect(logged).not.toMatch(/727/);
  });
});
