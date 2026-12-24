import { describe, expect, it, vi } from 'vitest';

import { TEST_USER_IDS, TEST_WATCHLIST_IDS } from '../src/lib/test-data/catalog';
import { listWatchlistOverviewSummaries, summarizeWatchlistItems } from '../src/lib/watchlist';
import {
  buildWatchlistItem,
  buildWatchlistMovie,
  buildWatchlistRow,
  buildWatchlistSummary,
  createWatchlistRepository,
} from './support';

const TODAY = '2026-12-24';
const WATCHED_AT = '2026-12-20T20:00:00+00:00';

const item = (id: number, title: string, releaseDate: string | null) => buildWatchlistItem({
  id: `item-${id}`,
  movie: buildWatchlistMovie(undefined, { id, releaseDate, title }),
});

describe('summarizeWatchlistItems', () => {
  it('counts what is left to watch and names the next movie to come out', () => {
    const items = [
      item(1, 'Later', '2027-05-01'),
      item(2, 'Already watched', '2026-12-25'),
      item(3, 'Next', '2027-01-15'),
      item(4, 'Out already', '2026-12-23'),
      item(5, 'No date', null),
    ];

    expect(summarizeWatchlistItems(items, { 2: WATCHED_AT }, TODAY)).toEqual({
      movieCount: 5,
      nextRelease: { releaseDate: '2027-01-15', title: 'Next' },
      toWatchCount: 4,
    });
  });

  it('counts a movie that comes out today as next', () => {
    expect(summarizeWatchlistItems([item(1, 'Today', TODAY)], {}, TODAY).nextRelease?.title)
      .toBe('Today');
  });

  it('handles an empty list', () => {
    expect(summarizeWatchlistItems([], {}, TODAY))
      .toEqual({ movieCount: 0, nextRelease: null, toWatchCount: 0 });
  });
});

describe('listWatchlistOverviewSummaries', () => {
  it('summarizes each list, asking once about a movie that is on both', async () => {
    const movieId = buildWatchlistRow().movie!.id;
    const listWatchedMovies = vi.fn(async () => ({ [movieId]: WATCHED_AT }));

    await expect(listWatchlistOverviewSummaries({
      repository: createWatchlistRepository({
        listItemsForWatchlist: async () => [buildWatchlistRow()],
        listWatchedMovies,
      }),
      today: TODAY,
      userId: TEST_USER_IDS.OWNER,
      watchlists: [
        buildWatchlistSummary({ id: TEST_WATCHLIST_IDS.PERSONAL }),
        buildWatchlistSummary({ id: TEST_WATCHLIST_IDS.SHARED, kind: 'shared' }),
      ],
    })).resolves.toEqual({
      [TEST_WATCHLIST_IDS.PERSONAL]: { movieCount: 1, nextRelease: null, toWatchCount: 0 },
      [TEST_WATCHLIST_IDS.SHARED]: { movieCount: 1, nextRelease: null, toWatchCount: 0 },
    });
    expect(listWatchedMovies).toHaveBeenCalledExactlyOnceWith(TEST_USER_IDS.OWNER, [movieId]);
  });
});
