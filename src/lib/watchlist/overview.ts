import { mapWatchlistRow } from './items';
import type {
  WatchedMovies,
  WatchlistItem,
  WatchlistOverviewSummary,
  WatchlistRepository,
  WatchlistSummary,
} from './types';
import { listWatchedMovies } from './watched';

/** How many release dates a row may need: yesterday, today and the one after. */
const UPCOMING_DATE_LIMIT = 3;

function dayBefore(date: string): string {
  const day = new Date(`${date}T00:00:00.000Z`);
  day.setUTCDate(day.getUTCDate() - 1);
  return day.toISOString().slice(0, 10);
}

/**
 * What one row of the Watchlists page says about a list, for one person.
 * `today` is the UTC date. The viewer may still be on the day before.
 */
export function summarizeWatchlistItems(
  items: readonly WatchlistItem[],
  watched: WatchedMovies,
  today: string,
): WatchlistOverviewSummary {
  const toWatch = items.filter((item) => !watched[item.movie.id]);
  const earliest = dayBefore(today);
  const titlesByDate = new Map<string, string>();

  for (const { movie: { releaseDate, title } } of toWatch) {
    if (releaseDate && releaseDate >= earliest && !titlesByDate.has(releaseDate)) {
      titlesByDate.set(releaseDate, title);
    }
  }

  const upcomingReleases = [...titlesByDate]
    .sort(([left], [right]) => left.localeCompare(right))
    .slice(0, UPCOMING_DATE_LIMIT)
    .map(([releaseDate, title]) => ({ releaseDate, title }));

  return { movieCount: items.length, toWatchCount: toWatch.length, upcomingReleases };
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
