import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ createServerSupabaseServiceRoleClient: vi.fn() }));

vi.mock('../src/lib/supabase/server', () => mocks);

import { GET } from '../src/app/api/cron/refresh-theaters/route';
import { findZipCoordinates } from '../src/lib/showtimes/zip-codes';

/** The daily run's area checks, against a small database and a small API Cinéma. */

type Row = Record<string, unknown>;

const THURSDAY = '2026-12-31T06:00:00.000Z';
const FRIDAY = '2027-01-01T06:00:00.000Z';
const MONDAY = '2027-01-04T06:00:00.000Z';
const HOME = findZipCoordinates('72712')!;
const BIG = 501;

let db: { area_checks: Map<string, Row>; home_zips: string[]; region_theaters: Map<string, Row>; theater_checks: Row | null };
let left: number;
/** Showings of each area. */
let showings: Record<string, Row[] | number>;
/** Theaters of each region. */
let cinemas: Record<string, Row[]>;
let intercept: (url: URL) => Response | undefined;
const fetchMock = vi.fn<(url: URL, init: RequestInit) => Promise<Response>>();

const cinema = (zip: string, extra: Row = {}) =>
  ({ id: `c${zip}`, lat: HOME.latitude, lng: HOME.longitude, postalCode: zip, ...extra });
const showing = (id: number, zip: string, movie: Row = { tmdbId: 603, title: 'The Matrix' }) =>
  ({ id: `s${id}`, cinema: cinema(zip), movie });
const farAway = (zip: string) => cinema(zip, { lat: 0, lng: 0 });

function table(name: keyof typeof db) {
  const answer = (data: unknown) => Promise.resolve({ data, error: null });

  return {
    select: () => {
      if (name === 'home_zips') return answer(db.home_zips.map((zip) => ({ zip })));
      if (name === 'theater_checks') return { maybeSingle: () => answer(db.theater_checks) };

      const rows = [...(db[name] as Map<string, Row>).values()];

      return {
        in: (_column: string, regions: string[]) => answer(rows.filter((row) => regions.includes(row.region as string))),
        or: (filter: string) => answer(rows.filter((row) => (
          filter.split(',').includes(`area.like.${(row.area as string).slice(0, 2)}*`)
        ))),
      };
    },
    upsert: async (row: Row) => {
      if (name === 'theater_checks') db.theater_checks = row;
      else (db[name] as Map<string, Row>).set((row.area ?? row.region) as string, row);

      return { error: null };
    },
  };
}

function answerLookup(url: URL): Response {
  const special = intercept(url);
  if (special) return special;

  left -= 1;
  const zip = url.searchParams.get('zip_code') ?? '';
  const offset = Number(url.searchParams.get('offset'));
  const size = Math.min(Number(url.searchParams.get('limit')), url.pathname === '/v1/showtimes' ? 50 : 200);
  const found = url.pathname === '/v1/movies' ? [{ tmdbId: 603, title: 'The Matrix' }]
    : url.pathname === '/v1/cinemas' ? cinemas[zip] ?? [farAway(`${zip}999`)]
      : showings[zip] ?? [];
  const rows = typeof found === 'number'
    ? Array.from({ length: found }, (_, index) => showing(index, `${zip}12`)) : found;

  return Response.json(
    { data: rows.slice(offset, offset + size), meta: { limit: size, total: rows.length } },
    { headers: { 'x-weekly-quota-remaining': String(left) } },
  );
}

async function run(at: string) {
  vi.setSystemTime(new Date(at));
  fetchMock.mockClear();
  const response = await GET(new Request('https://moviecal.test/api/cron/refresh-theaters', {
    headers: { authorization: 'Bearer cron-secret-for-tests' },
  }));

  return {
    asked: fetchMock.mock.calls.map(([url]) =>
      `${url.pathname.slice(4)} ${url.searchParams.get('zip_code') ?? 'US'}`),
    status: response.status,
  };
}

const usChecked = (at: string) => { db.theater_checks = { checked_at: at, playing_tmdb_ids: [603], unmatched_titles: [] }; };
const REGION_LOOKUPS = ['cinemas 64', 'cinemas 65', 'cinemas 72', 'cinemas 74'];

describe('the daily checks around home ZIP codes', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.stubEnv('CRON_SECRET', 'cron-secret-for-tests');
    vi.stubEnv('API_CINEMA_KEY', 'api-cinema-key-for-tests');
    vi.stubEnv('AMC_API_KEY', 'amc-key-for-tests');
    vi.stubGlobal('fetch', fetchMock.mockImplementation(async (url) => answerLookup(url)));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'info').mockImplementation(() => {});
    db = { area_checks: new Map(), home_zips: ['72712'], region_theaters: new Map(), theater_checks: null };
    left = 100;
    cinemas = { 72: [cinema('72712')] };
    showings = { 727: [showing(1, '72712')] };
    intercept = () => undefined;
    mocks.createServerSupabaseServiceRoleClient.mockImplementation(() => ({ from: table }));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    fetchMock.mockReset();
  });

  it('asks only the US check without a home ZIP code', async () => {
    db.home_zips = [];
    expect(await run(THURSDAY)).toEqual({ asked: ['movies US'], status: 200 });
    expect((await run(FRIDAY)).asked).toEqual([]);
  });

  it('reads the area after the US check, and again when the next check is due', async () => {
    expect(await run(THURSDAY)).toEqual({ asked: ['movies US', ...REGION_LOOKUPS, 'showtimes 727'], status: 200 });
    expect((await run(FRIDAY)).asked).toEqual([]);
    expect((await run(MONDAY)).asked).toEqual(['movies US', 'showtimes 727']);
    expect(db.area_checks.get('727')).toMatchObject({ checked_at: MONDAY, showings_on: '2027-01-05' });

    // The theaters of a region are read again after a month.
    usChecked('2027-01-28T06:00:00.000Z');
    expect((await run('2027-01-30T06:00:00.000Z')).asked).toEqual([...REGION_LOOKUPS, 'showtimes 727']);
  });

  it('checks one area once for two people', async () => {
    db.home_zips = ['72712', '72712', '72713'];
    expect((await run(THURSDAY)).asked.filter((lookup) => lookup === 'showtimes 727')).toHaveLength(1);
  });

  it('stores what each theater shows, AMC included, from every page', async () => {
    showings[727] = [
      ...Array.from({ length: 60 }, (_, index) => showing(index, '72712', { tmdbId: index % 2 ? 603 : 604 })),
      { ...showing(61, '72756', { rawTitle: 'AMÉLIE', title: 'Amélie!', tmdbId: null }), cinema: cinema('72756', { name: 'AMC 12' }) },
      { ...showing(62, '72712', { tmdbId: 999 }), removedAt: '2026-12-30T00:00:00Z' },
      // Its place isn't known, so it is in the middle of its ZIP code.
      { ...showing(63, '72701'), cinema: cinema('72701', { lat: null, lng: null }) },
    ];
    await run(THURSDAY);

    expect(db.area_checks.get('727')).toEqual({
      area: '727',
      checked_at: THURSDAY,
      showings_on: '2027-01-02',
      theaters: [
        { ...HOME, tmdb_ids: [604, 603], unmatched_titles: [] },
        { ...HOME, tmdb_ids: [], unmatched_titles: ['amelie'] },
        { ...findZipCoordinates('72701'), tmdb_ids: [603], unmatched_titles: [] },
      ].map(({ latitude, longitude, ...shows }) => ({ latitude, longitude, ...shows })),
    });
  });

  it('sends the area and the day, and logs no ZIP code', async () => {
    await run(THURSDAY);

    expect(fetchMock.mock.calls.map(([url]) => String(url)).slice(3, 6)).toEqual([
      'https://api.api-cinema.com/v1/cinemas?zip_code=72&limit=200&offset=0&country=US',
      'https://api.api-cinema.com/v1/cinemas?zip_code=74&limit=200&offset=0&country=US',
      'https://api.api-cinema.com/v1/showtimes?zip_code=727&date=2027-01-02&limit=50&offset=0&country=US',
    ]);
    expect(fetchMock.mock.calls.every(([, init]) => init.cache === 'no-store')).toBe(true);
    const logged = JSON.stringify([vi.mocked(console.info).mock.calls, vi.mocked(console.error).mock.calls]);
    expect(logged).toContain('[showtimes] Area 727: 1 lookup(s), 1 theaters on 2027-01-02.');
    expect(logged).not.toContain('72712');
  });

  it('gives up an area that is too big after one lookup, for a month', async () => {
    cinemas[65] = [cinema('65616')];
    showings = { 656: BIG, 727: 1 };

    // The other area alone can't give this home ZIP a "no" any more.
    expect((await run(THURSDAY)).asked.slice(5)).toEqual(['showtimes 656']);
    expect(db.area_checks.get('656')).toMatchObject({ theaters: null });
    expect((await run(MONDAY)).asked).toEqual(['movies US']);

    showings[656] = 500;
    usChecked('2027-01-28T06:00:00.000Z');
    const { asked } = await run('2027-01-30T06:00:00.000Z');
    expect(asked.slice(4)).toEqual(['showtimes 727', ...Array(10).fill('showtimes 656')]);
  });

  it('checks the areas checked longest ago first', async () => {
    cinemas = { 65: [cinema('65616')], 72: [cinema('72712')], 74: [cinema('74344')] };
    db.area_checks.set('656', { area: '656', checked_at: '2026-12-29T06:00:00Z', showings_on: '2026-12-29', theaters: [] });
    db.area_checks.set('727', { area: '727', checked_at: '2026-12-28T06:00:00Z', showings_on: '2026-12-29', theaters: [] });

    expect((await run(THURSDAY)).asked.slice(5)).toEqual(['showtimes 743', 'showtimes 727', 'showtimes 656']);
  });

  it.each([
    // After the US check and the four regions, 727 needs four and people keep 46.
    ['reads it when enough are left', THURSDAY, 55, 4],
    ['stops after its first lookup when one too few is left', THURSDAY, 54, 1],
    ['keeps 15 more for Thursday’s US check', MONDAY, 70, 4],
    ['stops on a Monday that would leave Thursday short', MONDAY, 69, 1],
  ])('%s', async (_case, day, weekly, lookups) => {
    showings[727] = 180;
    left = weekly;

    expect((await run(day)).asked.filter((lookup) => lookup === 'showtimes 727')).toHaveLength(lookups);
    expect(db.area_checks.has('727')).toBe(lookups === 4);
    expect(left).toBeGreaterThanOrEqual(40);
  });

  it('leaves people 40 lookups when it has to ask how many are left each day', async () => {
    usChecked('2027-01-07T06:00:00.000Z');
    left = 46;

    for (const day of ['08', '09', '10']) {
      expect((await run(`2027-01-${day}T06:00:00.000Z`)).asked).toHaveLength(1);
    }
    expect(left).toBe(43);
  });

  it.each<[string, (url: URL) => Response | undefined]>([
    ['a page fails', (url) => (url.searchParams.get('offset') === '50' ? new Response(null, { status: 500 }) : undefined)],
    ['a page is short', (url) => (url.searchParams.get('offset') === '50'
      ? Response.json({ data: [], meta: { total: 60 } }, { headers: { 'x-weekly-quota-remaining': '80' } }) : undefined)],
    ['the total is missing', (url) => (url.pathname === '/v1/showtimes'
      ? Response.json({ data: [] }, { headers: { 'x-weekly-quota-remaining': '80' } }) : undefined)],
    ['the weekly limit is reached', (url) => (url.pathname === '/v1/showtimes'
      ? Response.json({ error: { code: 'weekly_quota_exceeded' } }, { status: 429 }) : undefined)],
  ])('keeps the stored check when %s, and reads it again the next day', async (_case, trouble) => {
    const old = { area: '727', checked_at: '2026-12-28T06:00:00Z', showings_on: '2026-12-29', theaters: [] };
    db.area_checks.set('727', old);
    showings[727] = 60;
    intercept = trouble;

    expect((await run(THURSDAY)).status).toBe(200);
    expect(db.theater_checks).toMatchObject({ checked_at: THURSDAY });
    expect(db.area_checks.get('727')).toBe(old);

    intercept = () => undefined;
    expect((await run(FRIDAY)).asked).toEqual(['showtimes 727', 'showtimes 727']);
    expect(db.area_checks.get('727')).toMatchObject({ checked_at: FRIDAY, showings_on: '2027-01-02' });
  });

  it('leaves the areas for the next day when the US check fails', async () => {
    intercept = (url) => (url.pathname === '/v1/movies' ? new Response(null, { status: 500 }) : undefined);

    expect(await run(THURSDAY)).toEqual({ asked: ['movies US'], status: 502 });
    expect(db.area_checks.size).toBe(0);
  });

  it('keeps the US check when the home ZIP codes cannot be read', async () => {
    mocks.createServerSupabaseServiceRoleClient.mockImplementation(() => ({
      from: (name: keyof typeof db) => (name === 'home_zips'
        ? { select: async () => ({ data: null, error: { code: '42501', message: 'row with 72712' } }) }
        : table(name)),
    }));

    expect(await run(THURSDAY)).toEqual({ asked: ['movies US'], status: 200 });
    expect(db.theater_checks).toMatchObject({ checked_at: THURSDAY });
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('72712');
  });
});
