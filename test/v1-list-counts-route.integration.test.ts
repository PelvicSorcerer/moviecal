import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TEST_USER_IDS, TEST_WATCHLIST_IDS } from '../src/lib/test-data/catalog';
import type { WatchlistRepository, WatchlistRow } from '../src/lib/watchlist';
import { createSharedWatchlistReadRepository, personalWatchlistIdFor } from './support';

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
  createServerSupabaseServiceRoleClient: mocks.createServerSupabaseServiceRoleClient,
}));

vi.mock('../src/lib/supabase/watchlist', () => ({
  createSupabaseWatchlistRepository: mocks.createSupabaseWatchlistRepository,
}));

function row(movieId: number, title: string, releaseDate: string | null, itemId: string): WatchlistRow {
  return {
    added_at: '2026-12-01T00:00:00.000Z',
    id: itemId,
    movie: {
      id: movieId,
      raw_json: {},
      release_date: releaseDate,
      title,
      tmdb_id: movieId + 1000,
      updated_at: '2026-12-01T00:00:00.000Z',
    },
  };
}

const ROWS: Record<string, WatchlistRow[]> = {
  [TEST_WATCHLIST_IDS.PERSONAL]: [row(1, 'Out already', '2026-01-01', 'p1')],
  [TEST_WATCHLIST_IDS.SHARED]: [
    row(1, 'Out already', '2026-01-01', 's1'),
    row(2, 'Out yesterday', '2026-12-24', 's2'),
    row(3, 'Out soon', '2026-12-31', 's3'),
    row(4, 'No date', null, 's4'),
  ],
};

// The owner has watched movie 1 and the collaborator movie 2.
const WATCHED: Record<string, number[]> = {
  [TEST_USER_IDS.OWNER]: [1],
  [TEST_USER_IDS.COLLABORATOR]: [2],
};

const listItemsForWatchlist = vi.fn(async (watchlistId: string) => ROWS[watchlistId] ?? []);
const listSavedMovies = vi.fn(async (watchlistId: string) =>
  (ROWS[watchlistId] ?? []).map(({ id, movie }) => ({ itemId: id, tmdbId: movie!.tmdb_id })));

function setup(userId: string | null, overrides: Partial<WatchlistRepository> = {}): void {
  mocks.resolveAuthTokensWithClient.mockResolvedValue({
    refreshedSession: null,
    shouldClearCookies: false,
    user: userId ? { id: userId } : null,
  });
  mocks.createSupabaseWatchlistRepository.mockReturnValue(createSharedWatchlistReadRepository({
    listItemsForWatchlist,
    listSavedMovies,
    async listWatchedMovies(actorUserId, movieIds) {
      return Object.fromEntries((WATCHED[actorUserId] ?? [])
        .filter((id) => movieIds.includes(id))
        .map((id) => [id, '2026-12-02T00:00:00.000Z']));
    },
    ...overrides,
  }));
}

function request(path: string, token: string | null): Request {
  return new Request(`https://moviecal.test${path}`, {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
}

async function readSummaries(token: string | null = 'valid-token') {
  const { GET } = await import('../src/app/api/v1/watchlists/summaries/route');

  return GET(request('/api/v1/watchlists/summaries', token));
}

async function readSaved(token: string | null = 'valid-token') {
  const { GET } = await import('../src/app/api/v1/movies/saved/route');

  return GET(request('/api/v1/movies/saved', token));
}

describe('v1 list counts and saved movies (mobile Bearer surface)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-25T12:00:00.000Z'));
    setup(TEST_USER_IDS.OWNER);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.resetModules();
  });

  it("counts the owner's lists with their own watched marks, from yesterday on", async () => {
    const response = await readSummaries();

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      summaries: {
        [TEST_WATCHLIST_IDS.PERSONAL]: { movieCount: 1, toWatchCount: 0, upcomingReleases: [] },
        [TEST_WATCHLIST_IDS.SHARED]: {
          movieCount: 4,
          toWatchCount: 3,
          upcomingReleases: [
            { releaseDate: '2026-12-24', title: 'Out yesterday' },
            { releaseDate: '2026-12-31', title: 'Out soon' },
          ],
        },
      },
    });
  });

  it("uses an accepted editor's own marks on the shared list", async () => {
    setup(TEST_USER_IDS.COLLABORATOR);

    const { summaries } = await (await readSummaries()).json();

    expect(summaries[TEST_WATCHLIST_IDS.SHARED]).toEqual({
      movieCount: 4,
      toWatchCount: 3,
      upcomingReleases: [{ releaseDate: '2026-12-31', title: 'Out soon' }],
    });
  });

  it('maps each saved movie to the item on each list that holds it', async () => {
    const response = await readSaved();

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      savedMovies: {
        1001: { [TEST_WATCHLIST_IDS.PERSONAL]: 'p1', [TEST_WATCHLIST_IDS.SHARED]: 's1' },
        1002: { [TEST_WATCHLIST_IDS.SHARED]: 's2' },
        1003: { [TEST_WATCHLIST_IDS.SHARED]: 's3' },
        1004: { [TEST_WATCHLIST_IDS.SHARED]: 's4' },
      },
    });
  });

  it.each([TEST_USER_IDS.PENDING_INVITEE, TEST_USER_IDS.OUTSIDER])(
    'never reads or reveals the shared list for %s, and returns empty results',
    async (userId) => {
      setup(userId);

      const summaries = await (await readSummaries()).json();
      const saved = await (await readSaved()).json();

      expect(summaries).toEqual({
        summaries: {
          [personalWatchlistIdFor(userId)]: {
            movieCount: 0, toWatchCount: 0, upcomingReleases: [],
          },
        },
      });
      expect(saved).toEqual({ savedMovies: {} });
      expect(listItemsForWatchlist).not.toHaveBeenCalledWith(TEST_WATCHLIST_IDS.SHARED);
      expect(listSavedMovies).not.toHaveBeenCalledWith(TEST_WATCHLIST_IDS.SHARED);
    },
  );

  it('returns 401 for a missing bearer before anything is read', async () => {
    const responses = [await readSummaries(null), await readSaved(null)];

    for (const response of responses) {
      expect(response.status).toBe(401);
      await expect(response.json()).resolves.toEqual({ error: 'Unauthorized.' });
    }
    expect(mocks.resolveAuthTokensWithClient).not.toHaveBeenCalled();
    expect(mocks.createSupabaseWatchlistRepository).not.toHaveBeenCalled();
  });

  it('returns 401 for an invalid bearer before anything is read', async () => {
    setup(null);

    expect((await readSummaries()).status).toBe(401);
    expect((await readSaved()).status).toBe(401);
    expect(mocks.createServerSupabaseServiceRoleClient).not.toHaveBeenCalled();
    expect(mocks.createSupabaseWatchlistRepository).not.toHaveBeenCalled();
  });

  it('answers 500 with the common error shape when a read fails', async () => {
    setup(TEST_USER_IDS.OWNER, {
      async listItemsForWatchlist() { throw new Error('boom'); },
      async listSavedMovies() { throw new Error('boom'); },
    });

    for (const response of [await readSummaries(), await readSaved()]) {
      expect(response.status).toBe(500);
      await expect(response.json()).resolves.toEqual({ error: 'Internal server error.' });
    }
  });
});
