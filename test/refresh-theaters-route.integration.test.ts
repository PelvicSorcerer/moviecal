import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ createServerSupabaseServiceRoleClient: vi.fn() }));

vi.mock('../src/lib/supabase/server', () => mocks);

import { GET } from '../src/app/api/cron/refresh-theaters/route';

const SECRET = 'cron-secret-for-tests';
const fetchMock = vi.fn<(url: URL, init: RequestInit) => Promise<Response>>();
const upsert = vi.fn();
const maybeSingle = vi.fn();

const movie = (id: number, extra = {}) => ({ id: `m${id}`, title: `Movie ${id}`, tmdbId: id, ...extra });
const movies = (count: number, start = 1) => Array.from({ length: count }, (_, i) => movie(start + i));
const page = (data: unknown[], total = data.length, left = 90) => Response.json(
  { data, meta: { total } }, { headers: { 'x-weekly-quota-remaining': String(left) } },
);
const stored = (checkedAt: string) => ({
  data: { checked_at: checkedAt, playing_tmdb_ids: [603], unmatched_titles: [] }, error: null,
});

async function run(secret = SECRET) {
  const response = await GET(new Request('https://moviecal.test/api/cron/refresh-theaters', {
    headers: { authorization: `Bearer ${secret}` },
  }));

  return { body: await response.json(), status: response.status };
}

describe('GET /api/cron/refresh-theaters', () => {
  beforeEach(() => {
    // A Thursday.
    vi.useFakeTimers({ now: new Date('2026-12-31T06:00:00Z'), toFake: ['Date'] });
    vi.stubEnv('CRON_SECRET', SECRET);
    vi.stubEnv('API_CINEMA_KEY', 'api-cinema-key-for-tests');
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    upsert.mockResolvedValue({ error: null });
    maybeSingle.mockResolvedValue({ data: null, error: null });
    mocks.createServerSupabaseServiceRoleClient.mockImplementation(() => ({
      from: () => ({ select: () => ({ maybeSingle }), upsert }),
    }));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    for (const mock of [fetchMock, upsert, maybeSingle]) mock.mockReset();
  });

  it('refuses a caller without the secret', async () => {
    expect((await run('wrong')).status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('stores every movie that is playing, from all pages', async () => {
    fetchMock
      .mockResolvedValueOnce(page(movies(200), 203))
      .mockResolvedValueOnce(page([
        // One movie can come under two titles.
        movie(200, { id: 'again' }),
        movie(201),
        { id: 'raw', title: 'Amélie: 25th Anniversary', rawTitle: 'AMÉLIE', tmdbId: null },
      ], 203));

    expect(await run()).toEqual({
      status: 200,
      body: { checked: true, checkedAt: '2026-12-31T06:00:00.000Z', playingMovies: 201, unmatchedTitles: 2 },
    });
    expect(upsert).toHaveBeenCalledWith({
      id: true,
      checked_at: '2026-12-31T06:00:00.000Z',
      playing_tmdb_ids: Array.from({ length: 201 }, (_, i) => i + 1),
      unmatched_titles: ['amelie25thanniversary', 'amelie'],
    });
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([
      'https://api.api-cinema.com/v1/movies?playing=true&limit=200&offset=0&country=US',
      'https://api.api-cinema.com/v1/movies?playing=true&limit=200&offset=200&country=US',
    ]);
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ cache: 'no-store' });
  });

  it('asks nothing until the next check is due', async () => {
    maybeSingle.mockResolvedValue(stored('2026-12-31T00:00:01+00:00'));
    expect(await run()).toEqual({
      status: 200, body: { checked: false, checkedAt: '2026-12-31T00:00:01.000Z' },
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('asks nothing when it could not store the answer', async () => {
    maybeSingle.mockResolvedValue({ data: null, error: { message: 'no such table' } });
    expect((await run()).status).toBe(502);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ['too few lookups would be left for people', () => [page(movies(200), 400, 40)], 1],
    ['there are more movies than expected', () => [page(movies(200), 3001)], 1],
    ['a page is short', () => [page(movies(200), 400), page(movies(150, 201), 400)], 2],
    ['the total is missing', () => [Response.json({ data: movies(200) })], 1],
    ['the list changes between pages', () => [page(movies(200), 402), page(movies(200, 201), 401)], 2],
    ['nothing is playing', () => [page([])], 1],
    ['a later page fails', () => [page(movies(200), 600), new Response(null, { status: 500 })], 2],
    ['the weekly limit is reached', () => [
      Response.json({ error: { code: 'weekly_quota_exceeded' } }, { status: 429 }),
    ], 1],
  ])('keeps the last answer when %s', async (_case, answers, requests) => {
    for (const answer of answers()) fetchMock.mockResolvedValueOnce(answer);

    expect(await run()).toEqual({ status: 502, body: { error: 'The theater check failed.' } });
    expect(fetchMock).toHaveBeenCalledTimes(requests);
    expect(upsert).not.toHaveBeenCalled();
  });
});
