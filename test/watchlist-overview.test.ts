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
      toWatchCount: 4,
      upcomingReleases: [
        { releaseDate: '2026-12-23', title: 'Out already' },
        { releaseDate: '2027-01-15', title: 'Next' },
        { releaseDate: '2027-05-01', title: 'Later' },
      ],
    });
  });

  it('reaches back one day, for viewers who are behind UTC, and no further', () => {
    const items = [item(1, 'Two days ago', '2026-12-22'), item(2, 'Yesterday', '2026-12-23')];

    expect(summarizeWatchlistItems(items, {}, TODAY).upcomingReleases)
      .toEqual([{ releaseDate: '2026-12-23', title: 'Yesterday' }]);
  });

  it('keeps one title per date, and only the soonest three dates', () => {
    const items = [
      item(1, 'First', TODAY),
      item(2, 'Same day', TODAY),
      item(3, 'Second', '2026-12-25'),
      item(4, 'Third', '2026-12-26'),
      item(5, 'Fourth', '2026-12-27'),
    ];

    expect(summarizeWatchlistItems(items, {}, TODAY).upcomingReleases.map(({ title }) => title))
      .toEqual(['First', 'Second', 'Third']);
  });

  it('handles an empty list', () => {
    expect(summarizeWatchlistItems([], {}, TODAY))
      .toEqual({ movieCount: 0, toWatchCount: 0, upcomingReleases: [] });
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
      [TEST_WATCHLIST_IDS.PERSONAL]: { movieCount: 1, toWatchCount: 0, upcomingReleases: [] },
      [TEST_WATCHLIST_IDS.SHARED]: { movieCount: 1, toWatchCount: 0, upcomingReleases: [] },
    });
    expect(listWatchedMovies).toHaveBeenCalledExactlyOnceWith(TEST_USER_IDS.OWNER, [movieId]);
  });
});
