import { toUtcIsoString } from './items';
import { listUserWatchlists } from './shared';
import type {
  MovieListState,
  SavedMovies,
  WatchlistRepository,
  WatchlistSummary,
} from './types';

/** The user's lists, and which movies are already on each of them. */
export async function listWatchlistsWithSavedMovies(args: {
  repository: WatchlistRepository;
  userId: string;
}): Promise<{ savedMovies: SavedMovies; watchlists: WatchlistSummary[] }> {
  // Only lists this user can open are read, so nobody else's lists can leak in.
  const watchlists = await listUserWatchlists(args);
  const savedMovies: SavedMovies = {};

  await Promise.all(watchlists.map(async ({ id: watchlistId }) => {
    for (const { itemId, tmdbId } of await args.repository.listSavedMovies(watchlistId)) {
      savedMovies[tmdbId] = { ...savedMovies[tmdbId], [watchlistId]: itemId };
    }
  }));

  return { savedMovies, watchlists };
}

/**
 * Which of the user's lists one movie is on, and when they watched it. Only the
 * user's own mark is read, and only while the movie is on one of their lists.
 */
export async function getMovieListState(args: {
  repository: WatchlistRepository;
  tmdbId: number;
  userId: string;
  /** The user's lists, for a caller that is reading them anyway. */
  watchlists?: Promise<WatchlistSummary[]>;
}): Promise<MovieListState> {
  const [watchlists, movie] = await Promise.all([
    args.watchlists ?? listUserWatchlists(args),
    args.repository.findMovieByTmdbId(args.tmdbId),
  ]);

  if (!movie) {
    return { lists: [], watchedAt: null };
  }

  const lists = (await Promise.all(watchlists.map(async ({ id, name }) => {
    const item = await args.repository.findItemByMovieIdForWatchlist(id, movie.id);

    return item ? [{ itemId: item.id, name, watchlistId: id }] : [];
  }))).flat();

  if (lists.length === 0) {
    return { lists, watchedAt: null };
  }

  const watchedAt = (await args.repository.listWatchedMovies(args.userId, [movie.id]))[movie.id];

  return { lists, watchedAt: watchedAt ? toUtcIsoString(watchedAt) : null };
}
