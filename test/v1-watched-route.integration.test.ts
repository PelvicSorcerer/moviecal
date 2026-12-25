import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  TEST_ITEM_IDS,
  TEST_USER_IDS,
  TEST_WATCHLIST_IDS,
} from '../src/lib/test-data/catalog';
import type { WatchlistRepository } from '../src/lib/watchlist';
import { createSharedWatchlistReadRepository } from './support';

const mocks = vi.hoisted(() => ({
  resolveAuthTokensWithClient: vi.fn(),
  createServerSupabaseClient: vi.fn(),
  createServerSupabaseServiceRoleClient: vi.fn(),
  createSupabaseWatchlistRepository: vi.fn(),
}));

vi.mock('../src/lib/auth/identity', () => ({
  resolveAuthTokensWithClient: mocks.resolveAuthTokensWithClient,
}));

vi.mock('../src/lib/supabase/server', () => ({
  createServerSupabaseClient: mocks.createServerSupabaseClient,
  createServerSupabaseServiceRoleClient:
    mocks.createServerSupabaseServiceRoleClient,
}));

vi.mock('../src/lib/supabase/watchlist', () => ({
  createSupabaseWatchlistRepository: mocks.createSupabaseWatchlistRepository,
}));

const SHARED = TEST_WATCHLIST_IDS.SHARED;

/** Shared-list access rules plus a stateful per-person mark store. */
function createRepository(): WatchlistRepository {
  const marks = new Map<string, string>();
  const base = createSharedWatchlistReadRepository();
  let minute = 0;

  return createSharedWatchlistReadRepository({
    async findMovieIdForItem(watchlistId, itemId) {
      const rows = await base.listItemsForWatchlist(watchlistId);

      return rows.find((row) => row.id === itemId)?.movie?.id ?? null;
    },
    async listWatchedMovies(userId, movieIds) {
      return Object.fromEntries(movieIds.flatMap((movieId) => {
        const watchedAt = marks.get(`${userId}:${movieId}`);

        return watchedAt ? [[movieId, watchedAt]] : [];
      }));
    },
    async markMovieWatched(userId, movieId) {
      const key = `${userId}:${movieId}`;
      // The spelling Postgres uses, to show the route normalizes it.
      const watchedAt = marks.get(key) ?? `2026-12-25T10:0${minute++}:00+00:00`;

      marks.set(key, watchedAt);

      return watchedAt;
    },
    async unmarkMovieWatched(userId, movieId) {
      marks.delete(`${userId}:${movieId}`);
    },
  });
}

let repository = createRepository();

function actAs(userId: string | null): void {
  mocks.resolveAuthTokensWithClient.mockResolvedValue({
    refreshedSession: null,
    shouldClearCookies: false,
    user: userId ? { id: userId } : null,
  });
}

function request(method: string, path: string, token: string | null = 'valid-token'): Request {
  return new Request(`https://moviecal.test${path}`, {
    headers: token === null ? {} : { authorization: `Bearer ${token}` },
    method,
  });
}

async function setWatched(
  method: 'DELETE' | 'PUT',
  itemId: string,
  options: { token?: string | null; watchlistId?: string } = {},
) {
  const route = await import(
    '../src/app/api/v1/watchlists/[watchlistId]/items/[itemId]/watched/route'
  );
  const watchlistId = options.watchlistId ?? SHARED;

  return route[method](
    request(method, `/api/v1/watchlists/${watchlistId}/items/${itemId}/watched`, options.token),
    { params: Promise.resolve({ itemId, watchlistId }) },
  );
}

async function readItems(query = '') {
  const { GET } = await import('../src/app/api/v1/watchlists/[watchlistId]/route');
  const response = await GET(request('GET', `/api/v1/watchlists/${SHARED}${query}`), {
    params: Promise.resolve({ watchlistId: SHARED }),
  });

  expect(response.status).toBe(200);

  return (await response.json()) as {
    items: { id: string; watchedAt: string | null }[];
    page: { nextCursor: string | null };
  };
}

async function marksById(query = '') {
  const { items } = await readItems(query);

  return Object.fromEntries(items.map((item) => [item.id, item.watchedAt]));
}

describe('v1 watched marks', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    repository = createRepository();
    actAs(TEST_USER_IDS.OWNER);
    mocks.createServerSupabaseClient.mockReturnValue({ name: 'user-client' });
    mocks.createServerSupabaseServiceRoleClient.mockReturnValue({ name: 'service-role-client' });
    mocks.createSupabaseWatchlistRepository.mockImplementation(() => repository);
  });

  afterEach(() => {
    vi.resetModules();
  });

  it('marks once, keeps the first time, and unmarks repeatably', async () => {
    const first = await setWatched('PUT', TEST_ITEM_IDS.MATRIX);
    const again = await setWatched('PUT', TEST_ITEM_IDS.MATRIX);
    const expected = { id: TEST_ITEM_IDS.MATRIX, watchedAt: '2026-12-25T10:00:00.000Z' };

    expect([first.status, again.status]).toEqual([200, 200]);
    await expect(first.json()).resolves.toEqual(expected);
    await expect(again.json()).resolves.toEqual(expected);

    for (const response of [
      await setWatched('DELETE', TEST_ITEM_IDS.MATRIX),
      await setWatched('DELETE', TEST_ITEM_IDS.MATRIX),
    ]) {
      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({
        id: TEST_ITEM_IDS.MATRIX,
        watchedAt: null,
      });
    }
  });

  it('shows each member only their own marks', async () => {
    await setWatched('PUT', TEST_ITEM_IDS.MATRIX);
    actAs(TEST_USER_IDS.COLLABORATOR);
    await setWatched('PUT', TEST_ITEM_IDS.INCEPTION);

    expect(await marksById()).toMatchObject({
      [TEST_ITEM_IDS.MATRIX]: null,
      [TEST_ITEM_IDS.INCEPTION]: '2026-12-25T10:01:00.000Z',
    });

    actAs(TEST_USER_IDS.OWNER);

    expect(await marksById()).toMatchObject({
      [TEST_ITEM_IDS.MATRIX]: '2026-12-25T10:00:00.000Z',
      [TEST_ITEM_IDS.INCEPTION]: null,
    });
  });

  it('carries marks onto later pages', async () => {
    await setWatched('PUT', TEST_ITEM_IDS.INCEPTION);

    const firstPage = await readItems('?limit=2');
    const secondPage = await readItems(`?limit=2&cursor=${firstPage.page.nextCursor}`);

    expect(firstPage.items.map((item) => item.watchedAt)).toEqual([null, null]);
    expect(secondPage.items).toEqual([
      expect.objectContaining({
        id: TEST_ITEM_IDS.INCEPTION,
        watchedAt: '2026-12-25T10:00:00.000Z',
      }),
    ]);
  });

  it.each([TEST_USER_IDS.PENDING_INVITEE, TEST_USER_IDS.OUTSIDER])(
    'answers %s with the same 404 as an unknown list',
    async (userId) => {
      actAs(userId);

      for (const method of ['PUT', 'DELETE'] as const) {
        for (const watchlistId of [SHARED, TEST_WATCHLIST_IDS.UNKNOWN]) {
          const response = await setWatched(method, TEST_ITEM_IDS.MATRIX, { watchlistId });

          expect(response.status).toBe(404);
          await expect(response.json()).resolves.toEqual({ error: 'Watchlist not found.' });
        }
      }
    },
  );

  it.each(['PUT', 'DELETE'] as const)('answers %s for an item not on the list with 404', async (method) => {
    const response = await setWatched(method, 'not-on-this-list');

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({ error: 'Watchlist item not found.' });
  });

  it('rejects a missing bearer without touching data', async () => {
    for (const method of ['PUT', 'DELETE'] as const) {
      const response = await setWatched(method, TEST_ITEM_IDS.MATRIX, { token: null });

      expect(response.status).toBe(401);
    }

    expect(mocks.createSupabaseWatchlistRepository).not.toHaveBeenCalled();
  });

  it('rejects an invalid bearer', async () => {
    actAs(null);

    const response = await setWatched('PUT', TEST_ITEM_IDS.MATRIX);

    expect(response.status).toBe(401);
    expect(mocks.createSupabaseWatchlistRepository).not.toHaveBeenCalled();
  });
});
