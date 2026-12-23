import { WatchlistNotFoundError } from './errors';
import { requireWatchlistAccess } from './items';
import type { WatchedMovies, WatchlistItem, WatchlistRepository } from './types';

/** When the user watched each of these items' movies. Unwatched movies are left out. */
export async function listWatchedMovies(args: {
  items: WatchlistItem[];
  repository: WatchlistRepository;
  userId: string;
}): Promise<WatchedMovies> {
  if (args.items.length === 0) {
    return {};
  }

  return args.repository.listWatchedMovies(
    args.userId,
    args.items.map((item) => item.movie.id),
  );
}

/**
 * Marks one list item's movie as watched or unwatched, for the acting user only.
 *
 * The mark is private and does not change the list, so any access to the list is
 * enough; edit access is not needed. Marking twice keeps the first date.
 * Returns when the movie was watched, or null once it is unwatched.
 */
export async function setWatchlistItemWatched(args: {
  actorUserId: string;
  itemId: string;
  repository: WatchlistRepository;
  watched: boolean;
  /** Null targets the user's personal watchlist. */
  watchlistId: string | null;
}): Promise<string | null> {
  const watchlistId = args.watchlistId
    ?? (await args.repository.ensurePersonalWatchlist(args.actorUserId)).id;

  await requireWatchlistAccess({
    actorUserId: args.actorUserId,
    repository: args.repository,
    watchlistId,
  });
  const movieId = await args.repository.findMovieIdForItem(watchlistId, args.itemId);

  if (movieId === null) {
    throw new WatchlistNotFoundError('Watchlist item not found.');
  }

  if (args.watched) {
    return args.repository.markMovieWatched(args.actorUserId, movieId);
  }

  await args.repository.unmarkMovieWatched(args.actorUserId, movieId);

  return null;
}
