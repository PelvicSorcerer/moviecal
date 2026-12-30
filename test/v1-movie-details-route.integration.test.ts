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
import { createFriendsWorld } from './support/mocks/friends-world';

const mocks = vi.hoisted(() => ({
  resolveAuthTokensWithClient: vi.fn(),
  createServerSupabaseClient: vi.fn(),
  createServerSupabaseServiceRoleClient: vi.fn(),
  createSupabaseFriendsRepository: vi.fn(),
  createSupabaseWatchlistRepository: vi.fn(),
  loadTheaterCheck: vi.fn(),
}));

vi.mock('../src/lib/supabase/theater-checks', () => ({
  loadTheaterCheck: mocks.loadTheaterCheck,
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

vi.mock('../src/lib/supabase/friends', () => ({
  createSupabaseFriendsRepository: mocks.createSupabaseFriendsRepository,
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

let friends = createFriendsWorld();

function setup(userId: string | null, overrides: Partial<WatchlistRepository> = {}): void {
  mocks.resolveAuthTokensWithClient.mockResolvedValue({
    refreshedSession: null,
    shouldClearCookies: false,
    user: userId ? { id: userId } : null,
  });
  mocks.createSupabaseFriendsRepository.mockReturnValue(friends.repositoryFor(userId ?? ''));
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
    friends = createFriendsWorld();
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
    mocks.loadTheaterCheck.mockResolvedValueOnce({
      checkedAt: new Date().toISOString(), playingTmdbIds: new Set([MATRIX]), unmatchedTitles: new Set(),
    });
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
        showtimesDates: { from: '1999-03-01', until: '1999-06-29' },
        nearHome: { checkedOn: null, status: 'unknown' },
        theaterStatus: 'playing',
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
        showtimesDates: null,
        nearHome: { checkedOn: null, status: 'unknown' },
        theaterStatus: 'upcoming',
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

  describe('for someone in a friends circle', () => {
    const { COLLABORATOR, OUTSIDER, OWNER } = TEST_USER_IDS;

    beforeEach(async () => {
      await friends.repositoryFor(OWNER).createCircle('Film club', 'Ana');
      await friends.repositoryFor(OWNER).rotateInviteLink(friends.circleIdOf(OWNER), 'hash');
      await friends.repositoryFor(COLLABORATOR).joinCircle('hash', 'Ben');
      await friends.repositoryFor(OUTSIDER).joinCircle('hash', 'Cat');
      friends.setWants(OWNER, [movieIdOf(MATRIX)]);
      friends.setWants(COLLABORATOR, [movieIdOf(MATRIX), movieIdOf(INCEPTION)]);
    });

    it('names the friends who want to see the movie too, as friends/movies does', async () => {
      const shared = await friends.repositoryFor(OWNER).listSharedMovies();
      const body = await (await readMovie(MATRIX)).json();

      expect(body.friends).toEqual([{ id: friends.memberIdOf(COLLABORATOR), name: 'Ben' }]);
      expect(shared).toEqual([{ alreadyKnown: false, circleId: friends.circleIdOf(OWNER), memberIds: [body.friends[0].id], movieId: movieIdOf(MATRIX) }]);
      // Ben wants Inception, but the owner doesn't. Nobody has saved the last one.
      expect((await (await readMovie(INCEPTION)).json()).friends).toEqual([]);
      expect((await (await readMovie(UNSAVED)).json()).friends).toEqual([]);
    });

    it('follows the lists that count, and names friends the tab already knows about', async () => {
      const list = friends.addSharedList('Movie night', [OWNER, COLLABORATOR], [movieIdOf(INCEPTION)]);
      const owner = friends.repositoryFor(OWNER);
      const circleId = friends.circleIdOf(OWNER);
      const ben = { id: friends.memberIdOf(COLLABORATOR), name: 'Ben' };
      friends.setWants(COLLABORATOR, []);
      await owner.setListCounts(circleId, list, true);
      expect((await (await readMovie(INCEPTION)).json()).friends).toEqual([]);

      await friends.repositoryFor(COLLABORATOR).setListCounts(circleId, list, true);
      expect(await owner.listSharedMovies(movieIdOf(INCEPTION)))
        .toEqual([{ alreadyKnown: true, circleId, memberIds: [ben.id], movieId: movieIdOf(INCEPTION) }]);
      expect((await (await readMovie(INCEPTION)).json()).friends).toEqual([ben]);

      await owner.setListCounts(circleId, list, false);
      expect((await (await readMovie(INCEPTION)).json()).friends).toEqual([]);
    });

    it('names them for each circle, and leaves out a circle where nobody does', async () => {
      const [owner, ben] = [friends.repositoryFor(OWNER), friends.repositoryFor(COLLABORATOR)];
      const club = friends.circleIdOf(OWNER);
      expect((await (await readMovie(MATRIX)).json()).friendCircles).toEqual([
        { friends: [{ id: friends.memberIdOf(COLLABORATOR), name: 'Ben' }], id: club, name: 'Film club' },
      ]);

      const family = await owner.createAnotherCircle('Family', 'Mum');
      await owner.rotateInviteLink(family, 'family-hash');
      await ben.joinAnotherCircle('family-hash', 'Benjamin');
      const benjamin = { id: friends.memberIdOf(COLLABORATOR, family), name: 'Benjamin' };
      const both = await (await readMovie(MATRIX)).json();
      expect(both.friends).toEqual([{ id: friends.memberIdOf(COLLABORATOR), name: 'Ben' }]);
      expect(both.friendCircles).toEqual([
        { friends: both.friends, id: club, name: 'Film club' },
        { friends: [benjamin], id: family, name: 'Family' },
      ]);

      // A list that both count in the second circle only.
      friends.setWants(COLLABORATOR, []);
      const list = friends.addSharedList('Movie night', [OWNER, COLLABORATOR], [movieIdOf(MATRIX)]);
      for (const person of [owner, ben]) await person.setListCounts(family, list, true);
      expect(await (await readMovie(MATRIX)).json()).toMatchObject({
        friendCircles: [{ friends: [benjamin], id: family, name: 'Family' }], friends: [],
      });
      expect((await (await readMovie(UNSAVED)).json()).friendCircles).toEqual([]);
    });

    it('still loads, without friends, when that part fails', async () => {
      const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
      mocks.createSupabaseFriendsRepository.mockReturnValue({
        listOwnCircles: async () => { throw new Error('secret'); },
      });

      const response = await readMovie(MATRIX);

      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body).toMatchObject({ movie: { tmdbId: MATRIX }, watchedAt: '2026-12-25T10:00:00.000Z' });
      expect(body).not.toHaveProperty('friends');
      expect(body).not.toHaveProperty('friendCircles');
      expect(logged.mock.calls.flat().join()).not.toContain('secret');
      logged.mockRestore();
    });
  });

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
