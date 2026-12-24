import { mapWatchlistRow } from './items';
import type {
  WatchedMovies,
  WatchlistItem,
  WatchlistOverviewSummary,
  WatchlistRepository,
  WatchlistSummary,
} from './types';
import { listWatchedMovies } from './watched';

/** What one row of the Watchlists page says about a list, for one person. */
export function summarizeWatchlistItems(
  items: readonly WatchlistItem[],
  watched: WatchedMovies,
  today: string,
): WatchlistOverviewSummary {
  const toWatch = items.filter((item) => !watched[item.movie.id]);
  let nextRelease: WatchlistOverviewSummary['nextRelease'] = null;

  for (const { movie: { releaseDate, title } } of toWatch) {
    if (
      releaseDate
      && releaseDate >= today
      && (!nextRelease || releaseDate < nextRelease.releaseDate)
    ) {
      nextRelease = { releaseDate, title };
    }
  }

  return { movieCount: items.length, nextRelease, toWatchCount: toWatch.length };
}

/** Summaries by list id. Pass only lists that this user can open. */
export async function listWatchlistOverviewSummaries(args: {
  repository: WatchlistRepository;
  today: string;
  userId: string;
  watchlists: readonly WatchlistSummary[];
}): Promise<Record<string, WatchlistOverviewSummary>> {
  const lists = await Promise.all(args.watchlists.map(async ({ id }) => ({
    id,
    items: (await args.repository.listItemsForWatchlist(id)).map(mapWatchlistRow),
  })));
  const itemsByMovieId = new Map(
    lists.flatMap(({ items }) => items).map((item) => [item.movie.id, item]),
  );
  const watched = await listWatchedMovies({
    items: [...itemsByMovieId.values()],
    repository: args.repository,
    userId: args.userId,
  });

  return Object.fromEntries(lists.map(({ id, items }) => [
    id,
    summarizeWatchlistItems(items, watched, args.today),
  ]));
}
