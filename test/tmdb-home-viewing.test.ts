/** MOV-776: what TMDb knows about watching a movie at home in the US. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TMDbResponseCache } from '../src/lib/tmdb/cache';
import { clearTMDbResponseCache, getHomeViewing } from '../src/lib/tmdb/client';

const provider = [{ display_priority: 1, logo_path: '/a.png', provider_id: 2, provider_name: 'Apple TV Store' }];
const answerWith = (us: unknown, releases: Array<[type: number, day: string]> = []) => {
  const payload = {
    id: 603,
    release_dates: { results: [
      { iso_3166_1: 'FR', release_dates: [{ release_date: '1999-01-01T00:00:00.000Z', type: 4 }] },
      { iso_3166_1: 'US', release_dates: releases.map(([type, day]) =>
        ({ release_date: `${day}T00:00:00.000Z`, type })) },
    ] },
    'watch/providers': { results: { FR: { flatrate: provider }, ...(us ? { US: us } : {}) } },
  };

  return vi.fn(async (_url: URL | RequestInfo) => new Response(JSON.stringify(payload)));
};
const read = (fetchImpl: typeof fetch) => getHomeViewing(603, fetchImpl, { cache: null });

beforeEach(() => {
  clearTMDbResponseCache();
  vi.stubEnv('TMDB_API_KEY', 'tmdb-key-for-tests');
});

afterEach(() => { vi.unstubAllEnvs(); });

describe('watching a movie at home, from TMDb', () => {
  it.each(['flatrate', 'free', 'ads', 'rent'])('can be watched when the US has it under %s', async (kind) => {
    expect(await read(answerWith({ link: 'https://www.themoviedb.org', [kind]: provider })))
      .toEqual({ firstHomeRelease: null, isSold: false, isWatchable: true });
  });

  it('keeps apart what is only for sale, which can be a preorder', async () => {
    expect(await read(answerWith({ buy: provider }, [[3, '2026-11-06'], [4, '2027-01-05']])))
      .toEqual({ firstHomeRelease: '2027-01-05', isSold: true, isWatchable: false });
  });

  it('counts no other country, no empty list and no theater date', async () => {
    const nowhere = { firstHomeRelease: null, isSold: false, isWatchable: false };
    expect(await read(answerWith(null, [[1, '1999-03-24'], [3, '1999-03-31']]))).toEqual(nowhere);
    expect(await read(answerWith({ buy: [], rent: [] }))).toEqual(nowhere);
  });

  it('takes the first digital, disc or TV release', async () => {
    expect(await read(answerWith(null, [[6, '2001-05-05'], [5, '1999-09-21'], [4, '2008-01-01']])))
      .toMatchObject({ firstHomeRelease: '1999-09-21' });
  });

  it('refuses an answer without providers', async () => {
    const without = async () => new Response(JSON.stringify({ id: 603, release_dates: { results: [] } }));
    await expect(read(without)).rejects.toThrow('TMDb returned an invalid response.');
    await expect(getHomeViewing(0)).rejects.toThrow('A valid TMDb movie id is required.');
  });

  it('asks once a day for a movie, and says nothing but which one', async () => {
    let now = 0;
    const options = { cache: new TMDbResponseCache({ now: () => now }) };
    const fetchMock = answerWith({ rent: provider });
    await getHomeViewing(603, fetchMock, options);
    now = 24 * 60 * 60_000 - 1;
    await getHomeViewing(603, fetchMock, options);
    expect(fetchMock).toHaveBeenCalledOnce();
    const url = new URL(String(fetchMock.mock.calls[0]![0]));
    expect(url.pathname).toBe('/3/movie/603');
    expect(Object.fromEntries(url.searchParams))
      .toEqual({ api_key: 'tmdb-key-for-tests', append_to_response: 'release_dates,watch/providers' });
    now += 1;
    await getHomeViewing(603, fetchMock, options);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
