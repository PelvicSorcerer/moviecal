import { listUserWatchlists } from './shared';
import type { SavedMovies, WatchlistRepository, WatchlistSummary } from './types';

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
