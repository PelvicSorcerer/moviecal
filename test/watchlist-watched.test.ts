import { describe, expect, it, vi } from 'vitest';

import {
  listWatchedMovies,
  setWatchlistItemWatched,
  WatchlistAccessError,
  WatchlistNotFoundError,
} from '../src/lib/watchlist';
import { TEST_USER_IDS, TEST_WATCHLIST_IDS } from '../src/lib/test-data/catalog';
import { buildWatchlistItem, createWatchlistRepository } from './support';

const WATCHED_AT = '2026-12-20T20:00:00+00:00';

function setup(overrides: Parameters<typeof createWatchlistRepository>[0] = {}) {
  return createWatchlistRepository({
    findMovieIdForItem: vi.fn(async () => 42),
    listWatchedMovies: vi.fn(async () => ({ 42: WATCHED_AT })),
    markMovieWatched: vi.fn(async () => WATCHED_AT),
    unmarkMovieWatched: vi.fn(async () => {}),
    ...overrides,
  });
}

describe('setWatchlistItemWatched', () => {
  it('marks the movie for the acting user and returns the date', async () => {
    const repository = setup();

    await expect(setWatchlistItemWatched({
      actorUserId: TEST_USER_IDS.OWNER,
      itemId: 'item-1',
      repository,
      watched: true,
      watchlistId: TEST_WATCHLIST_IDS.SHARED,
    })).resolves.toBe(WATCHED_AT);
    expect(repository.findMovieIdForItem).toHaveBeenCalledWith(TEST_WATCHLIST_IDS.SHARED, 'item-1');
    expect(repository.markMovieWatched).toHaveBeenCalledWith(TEST_USER_IDS.OWNER, 42);
  });

  it('unmarks the movie, using the personal list when none is given', async () => {
    const repository = setup();

    await expect(setWatchlistItemWatched({
      actorUserId: TEST_USER_IDS.OWNER,
      itemId: 'item-1',
      repository,
      watched: false,
      watchlistId: null,
    })).resolves.toBeNull();
    expect(repository.findMovieIdForItem).toHaveBeenCalledWith(TEST_WATCHLIST_IDS.PERSONAL, 'item-1');
    expect(repository.unmarkMovieWatched).toHaveBeenCalledWith(TEST_USER_IDS.OWNER, 42);
    expect(repository.markMovieWatched).not.toHaveBeenCalled();
  });

  it('refuses someone without access to the list before looking up the item', async () => {
    const repository = setup();

    await expect(setWatchlistItemWatched({
      actorUserId: TEST_USER_IDS.OUTSIDER,
      itemId: 'item-1',
      repository,
      watched: true,
      watchlistId: TEST_WATCHLIST_IDS.SHARED,
    })).rejects.toThrow(WatchlistAccessError);
    expect(repository.findMovieIdForItem).not.toHaveBeenCalled();
    expect(repository.markMovieWatched).not.toHaveBeenCalled();
  });

  it('reports an item that is not on the list', async () => {
    const repository = setup({ findMovieIdForItem: async () => null });

    await expect(setWatchlistItemWatched({
      actorUserId: TEST_USER_IDS.OWNER,
      itemId: 'gone',
      repository,
      watched: true,
      watchlistId: TEST_WATCHLIST_IDS.SHARED,
    })).rejects.toThrow(WatchlistNotFoundError);
    expect(repository.markMovieWatched).not.toHaveBeenCalled();
  });
});

describe('listWatchedMovies', () => {
  it('asks only about the movies on the list, and not at all for an empty one', async () => {
    const repository = setup();
    const item = buildWatchlistItem();

    await expect(listWatchedMovies({ items: [], repository, userId: 'user-1' })).resolves.toEqual({});
    expect(repository.listWatchedMovies).not.toHaveBeenCalled();

    await listWatchedMovies({ items: [item], repository, userId: 'user-1' });
    expect(repository.listWatchedMovies).toHaveBeenCalledWith('user-1', [item.movie.id]);
  });
});
