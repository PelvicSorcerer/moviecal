import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  TEST_ITEM_IDS,
  TEST_TMDB_IDS,
  TEST_USER_IDS,
  TEST_WATCHLIST_IDS,
} from '../src/lib/test-data/catalog';
import type { WatchlistRepository, WatchlistRow } from '../src/lib/watchlist';
import {
  buildWatchlistRow,
  createSharedWatchlistReadRepository,
  personalWatchlistIdFor,
} from './support';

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

const { MATRIX, INCEPTION } = TEST_TMDB_IDS;
const { PERSONAL, SHARED } = TEST_WATCHLIST_IDS;
const UNSAVED = 27_205_999;

const ROWS: Record<string, WatchlistRow[]> = {
  [PERSONAL]: [buildWatchlistRow(MATRIX, { id: 'personal-matrix' })],
  [SHARED]: [
    buildWatchlistRow(MATRIX, { id: TEST_ITEM_IDS.MATRIX }),
    buildWatchlistRow(INCEPTION, { id: TEST_ITEM_IDS.INCEPTION }),
  ],
};
const ALL_ROWS = Object.values(ROWS).flat();
const movieIdOf = (tmdbId: number) => (
  ALL_ROWS.find(({ movie }) => movie?.tmdb_id === tmdbId)!.movie!.id
);

// Each person's own marks. Inception is watched by the collaborator alone.
const WATCHED: Record<string, Record<number, string>> = {
  [TEST_USER_IDS.OWNER]: { [movieIdOf(MATRIX)]: '2026-12-25T10:00:00+00:00' },
  [TEST_USER_IDS.COLLABORATOR]: { [movieIdOf(INCEPTION)]: '2026-12-25T11:00:00+00:00' },
  [TEST_USER_IDS.OUTSIDER]: { [movieIdOf(MATRIX)]: '2026-12-25T12:00:00+00:00' },
};

const refuseWrite = vi.fn(async () => { throw new Error('A read must not write.'); });
const findItemByMovieIdForWatchlist = vi.fn(async (watchlistId: string, movieId: number) => (
  ROWS[watchlistId]?.find(({ movie }) => movie?.id === movieId) ?? null
));
const fetchMock = vi.fn();

function setup(userId: string | null, overrides: Partial<WatchlistRepository> = {}): void {
  mocks.resolveAuthTokensWithClient.mockResolvedValue({
    refreshedSession: null,
    shouldClearCookies: false,
    user: userId ? { id: userId } : null,
  });
  mocks.createSupabaseWatchlistRepository.mockReturnValue(createSharedWatchlistReadRepository({
    findItemByMovieIdForWatchlist,
    async findMovieByTmdbId(tmdbId) {
      return ALL_ROWS.find(({ movie }) => movie?.tmdb_id === tmdbId)?.movie ?? null;
    },
    async listItemsForWatchlist(watchlistId) {
      return ROWS[watchlistId] ?? [];
    },
    async listSavedMovies(watchlistId) {
      return (ROWS[watchlistId] ?? [])
        .map(({ id, movie }) => ({ itemId: id, tmdbId: movie!.tmdb_id }));
    },
    async listWatchedMovies(actorUserId, movieIds) {
      return Object.fromEntries(Object.entries(WATCHED[actorUserId] ?? {})
        .filter(([movieId]) => movieIds.includes(Number(movieId))));
    },
    insertItemForWatchlist: refuseWrite,
    markMovieWatched: refuseWrite,
    upsertMovie: refuseWrite,
    ...overrides,
  }));
}

function request(path: string, token: string | null = 'valid-token'): Request {
  return new Request(`https://moviecal.test/api/v1${path}`, {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
}

async function readMovie(tmdbId: number | string, token?: string | null) {
  const { GET } = await import('../src/app/api/v1/movies/[tmdbId]/route');

  return GET(request(`/movies/${tmdbId}`, token), {
    params: Promise.resolve({ tmdbId: String(tmdbId) }),
  });
}

describe('v1 movie details route (mobile Bearer surface)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('TMDB_API_KEY', 'tmdb-key-for-tests');
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockImplementation(async (url: URL) => Response.json({
      id: Number(url.pathname.split('/').pop()), title: 'A movie',
    }));
    setup(TEST_USER_IDS.OWNER);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("returns the movie, the caller's lists and their own mark, and writes nothing", async () => {
    fetchMock.mockImplementation(async () => Response.json({
      id: MATRIX,
      title: 'The Matrix',
      release_date: '1999-03-31',
      poster_path: '/matrix.jpg',
      overview: 'A hacker discovers the truth.',
      imdb_id: 'tt0133093',
      runtime: 136,
      genres: [{ id: 28, name: 'Action' }],
      credits: {
        cast: [{ name: 'Keanu Reeves', character: 'Neo', profile_path: '/keanu.jpg' }],
        crew: [{ name: 'Lana Wachowski', job: 'Director' }],
      },
      videos: {
        results: [{ key: 'vKQi3bBA1y8', official: true, site: 'YouTube', type: 'Trailer' }],
      },
    }));

    const response = await readMovie(MATRIX);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      movie: {
        tmdbId: MATRIX,
        title: 'The Matrix',
        releaseDate: '1999-03-31',
        posterPath: '/matrix.jpg',
        overview: 'A hacker discovers the truth.',
        imdbId: 'tt0133093',
        runtimeMinutes: 136,
        genres: ['Action'],
        directors: ['Lana Wachowski'],
        cast: [{ name: 'Keanu Reeves', character: 'Neo', profilePath: '/keanu.jpg' }],
        trailerUrl: 'https://www.youtube.com/watch?v=vKQi3bBA1y8',
      },
      lists: [
        { watchlistId: PERSONAL, name: 'My watchlist', itemId: 'personal-matrix' },
        { watchlistId: SHARED, name: 'Friday movie night', itemId: TEST_ITEM_IDS.MATRIX },
      ],
      watchedAt: '2026-12-25T10:00:00.000Z',
    });
    expect(refuseWrite).not.toHaveBeenCalled();
  });

  it('answers 200 for a movie TMDb knows little about, on no list', async () => {
    const response = await readMovie(UNSAVED);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      movie: {
        tmdbId: UNSAVED,
        title: 'A movie',
        releaseDate: null,
        posterPath: null,
        overview: null,
        imdbId: null,
        runtimeMinutes: null,
        genres: [],
        directors: [],
        cast: [],
        trailerUrl: null,
      },
      lists: [],
      watchedAt: null,
    });
  });

  it.each([TEST_USER_IDS.OWNER, TEST_USER_IDS.COLLABORATOR])(
    'agrees with movies/saved and the list detail for %s',
    async (userId) => {
      setup(userId);

      const { GET: getSaved } = await import('../src/app/api/v1/movies/saved/route');
      const { GET: getList } = await import('../src/app/api/v1/watchlists/[watchlistId]/route');
      const { savedMovies } = await (await getSaved(request('/movies/saved'))).json();
      const detail = await (await getList(request(`/watchlists/${SHARED}`), {
        params: Promise.resolve({ watchlistId: SHARED }),
      })).json();

      for (const tmdbId of [MATRIX, INCEPTION]) {
        const { lists, watchedAt } = await (await readMovie(tmdbId)).json();
        const item = detail.items.find(
          (entry: { movie: { tmdbId: number } }) => entry.movie.tmdbId === tmdbId,
        );

        expect(Object.fromEntries(lists.map(
          (list: { itemId: string; watchlistId: string }) => [list.watchlistId, list.itemId],
        ))).toEqual(savedMovies[tmdbId]);
        expect(watchedAt).toBe(item.watchedAt);
      }
    },
  );

  it.each([TEST_USER_IDS.PENDING_INVITEE, TEST_USER_IDS.OUTSIDER])(
    'never reads or reveals the shared list for %s',
    async (userId) => {
      setup(userId);

      const { lists, watchedAt } = await (await readMovie(MATRIX)).json();

      // The outsider's old mark stays hidden too: the movie is on none of their lists.
      expect({ lists, watchedAt }).toEqual({ lists: [], watchedAt: null });
      expect(findItemByMovieIdForWatchlist.mock.calls.map(([watchlistId]) => watchlistId))
        .toEqual([personalWatchlistIdFor(userId)]);
    },
  );

  it.each(['abc', '0', '-1', '1.5', '1e3', '2147483648'])('answers 400 for the id %s', async (id) => {
    const response = await readMovie(id);

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: 'A valid movie id is required.' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('answers 401 for a missing or invalid bearer before anything is read', async () => {
    const missing = await readMovie(MATRIX, null);
    setup(null);
    const invalid = await readMovie(MATRIX);

    for (const response of [missing, invalid]) {
      expect(response.status).toBe(401);
      await expect(response.json()).resolves.toEqual({ error: 'Unauthorized.' });
    }
    expect(mocks.createSupabaseWatchlistRepository).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('answers 404 for a movie TMDb does not know', async () => {
    fetchMock.mockImplementation(async () => new Response('{}', { status: 404 }));

    const response = await readMovie(UNSAVED);

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({ error: 'Movie not found.' });
  });

  it('answers 503 when TMDb is not set up', async () => {
    vi.stubEnv('TMDB_API_KEY', '');

    const response = await readMovie(MATRIX);

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({
      error: 'Movie details are unavailable until TMDb is configured.',
    });
  });

  it('answers 500 with the common error shape when a read fails', async () => {
    setup(TEST_USER_IDS.OWNER, {
      async findMovieByTmdbId() { throw new Error('boom'); },
    });

    const response = await readMovie(MATRIX);

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({ error: 'Internal server error.' });
  });
});
