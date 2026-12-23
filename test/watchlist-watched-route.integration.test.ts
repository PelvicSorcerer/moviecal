import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

import { createWatchedAggregate } from '../src/lib/supabase/watchlist/watched';
import type { ServerSupabaseClient } from '../src/lib/supabase/server';
import { WatchlistDataError } from '../src/lib/watchlist';
import { TEST_USER_IDS, TEST_WATCHLIST_IDS } from '../src/lib/test-data/catalog';
import { createWatchlistRepository } from './support';

const mocks = vi.hoisted(() => ({
  authenticateApiRequest: vi.fn(),
  createSupabaseWatchlistRepository: vi.fn(),
}));

vi.mock('../src/lib/auth/session', () => ({
  authenticateApiRequest: mocks.authenticateApiRequest,
}));
vi.mock('../src/lib/supabase/server', () => ({
  createServerSupabaseClient: vi.fn(),
  createServerSupabaseServiceRoleClient: vi.fn(),
}));
vi.mock('../src/lib/supabase/watchlist', () => ({
  createSupabaseWatchlistRepository: mocks.createSupabaseWatchlistRepository,
}));

const WATCHED_AT = '2026-12-20T20:00:00+00:00';

async function call(method: 'PUT' | 'DELETE', watchlistId: string) {
  const route = await import('../src/app/api/watchlist/[id]/watched/route');

  return route[method](
    new NextRequest(`https://moviecal.test/api/watchlist/item-1/watched?watchlist_id=${watchlistId}`, { method }),
    { params: Promise.resolve({ id: 'item-1' }) },
  );
}

describe('/api/watchlist/[id]/watched', () => {
  const markMovieWatched = vi.fn(async () => WATCHED_AT);
  const unmarkMovieWatched = vi.fn(async () => {});

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.authenticateApiRequest.mockResolvedValue({
      accessToken: 'access-token',
      user: { id: TEST_USER_IDS.OWNER },
      applyAuthCookies: (response: NextResponse) => response.cookies.set('session', 'refreshed'),
    });
    mocks.createSupabaseWatchlistRepository.mockReturnValue(
      createWatchlistRepository({
        findMovieIdForItem: async () => 42,
        markMovieWatched,
        unmarkMovieWatched,
      }),
    );
  });

  it('marks with PUT and unmarks with DELETE', async () => {
    const marked = await call('PUT', TEST_WATCHLIST_IDS.SHARED);

    expect(marked.status).toBe(200);
    expect(marked.cookies.get('session')?.value).toBe('refreshed');
    await expect(marked.json()).resolves.toEqual({ id: 'item-1', watchedAt: WATCHED_AT });
    expect(markMovieWatched).toHaveBeenCalledWith(TEST_USER_IDS.OWNER, 42);

    const unmarked = await call('DELETE', TEST_WATCHLIST_IDS.SHARED);

    await expect(unmarked.json()).resolves.toEqual({ id: 'item-1', watchedAt: null });
    expect(unmarkMovieWatched).toHaveBeenCalledWith(TEST_USER_IDS.OWNER, 42);
  });

  it('refuses a list the person cannot open', async () => {
    expect((await call('PUT', 'someone-elses-list')).status).toBe(403);
    expect(markMovieWatched).not.toHaveBeenCalled();
  });

  it('refuses a signed-out caller', async () => {
    mocks.authenticateApiRequest.mockResolvedValue(
      NextResponse.json({ error: 'Sign in.' }, { status: 401 }),
    );

    expect((await call('PUT', TEST_WATCHLIST_IDS.SHARED)).status).toBe(401);
    expect(markMovieWatched).not.toHaveBeenCalled();
  });
});

describe('createWatchedAggregate', () => {
  function client(result: { data: unknown; error: unknown }) {
    const chain: Record<string, unknown> = {
      single: vi.fn(async () => result),
      then: (resolve: (value: unknown) => void) => Promise.resolve(result).then(resolve),
    };

    for (const method of ['select', 'eq', 'in', 'upsert', 'delete']) {
      chain[method] = vi.fn(() => chain);
    }

    return { chain, client: { from: vi.fn(() => chain) } as unknown as ServerSupabaseClient };
  }

  it('reads and writes marks only through the signed-in user’s client', async () => {
    const user = client({ data: { watched_at: WATCHED_AT }, error: null });
    const admin = client({ data: null, error: null });
    const aggregate = createWatchedAggregate({ adminClient: admin.client, userClient: user.client });

    await expect(aggregate.markMovieWatched('user-1', 42)).resolves.toBe(WATCHED_AT);
    expect(user.chain.upsert).toHaveBeenCalledWith(
      { movie_id: 42, user_id: 'user-1' },
      { ignoreDuplicates: true, onConflict: 'user_id,movie_id' },
    );
    await aggregate.unmarkMovieWatched('user-1', 42);
    expect(user.chain.delete).toHaveBeenCalledOnce();
    expect(admin.client.from).not.toHaveBeenCalled();
  });

  it('reads a long list in batches', async () => {
    const user = client({ data: [{ movie_id: 7, watched_at: WATCHED_AT }], error: null });
    const aggregate = createWatchedAggregate({ adminClient: user.client, userClient: user.client });
    const movieIds = Array.from({ length: 450 }, (_, index) => index + 1);

    await expect(aggregate.listWatchedMovies('user-1', movieIds)).resolves.toEqual({ 7: WATCHED_AT });
    expect(vi.mocked(user.chain.in as () => void).mock.calls.map(([, ids]: unknown[]) => (ids as number[]).length))
      .toEqual([200, 200, 50]);
  });

  it('surfaces a database error', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const failing = client({ data: null, error: { message: 'down' } }).client;
    const aggregate = createWatchedAggregate({ adminClient: failing, userClient: failing });

    await expect(aggregate.listWatchedMovies('user-1', [1])).rejects.toThrow(WatchlistDataError);
    await expect(aggregate.markMovieWatched('user-1', 1)).rejects.toThrow(WatchlistDataError);
    await expect(aggregate.unmarkMovieWatched('user-1', 1)).rejects.toThrow(WatchlistDataError);
    consoleSpy.mockRestore();
  });
});
