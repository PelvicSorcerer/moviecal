import type { WatchedMovies } from '../../watchlist';
import type { ServerSupabaseClient } from '../server';
import { throwSupabaseError } from './shared';

/** Ids per request, so a long list cannot outgrow the URL or the row limit. */
const MOVIE_ID_BATCH_SIZE = 200;

/**
 * Private watched marks. Marks are always read and written as the signed-in
 * user, never with the service role, so row level security also keeps one
 * person's marks from everyone else.
 */
export function createWatchedAggregate(args: {
  adminClient: ServerSupabaseClient;
  userClient: ServerSupabaseClient;
}) {
  return {
    async findMovieIdForItem(watchlistId: string, itemId: string): Promise<number | null> {
      const { data, error } = await args.adminClient
        .from('watchlist_items')
        .select('movie_id')
        .eq('id', itemId)
        .eq('watchlist_id', watchlistId)
        .maybeSingle();

      if (error) {
        throwSupabaseError(error);
      }

      return data?.movie_id ?? null;
    },

    async listWatchedMovies(userId: string, movieIds: number[]): Promise<WatchedMovies> {
      const batches: number[][] = [];

      for (let start = 0; start < movieIds.length; start += MOVIE_ID_BATCH_SIZE) {
        batches.push(movieIds.slice(start, start + MOVIE_ID_BATCH_SIZE));
      }

      const results = await Promise.all(batches.map((batch) => args.userClient
        .from('watched_movies')
        .select('movie_id, watched_at')
        .eq('user_id', userId)
        .in('movie_id', batch)));

      return Object.fromEntries(results.flatMap(({ data, error }) => {
        if (error) {
          throwSupabaseError(error);
        }

        return data.map((row) => [row.movie_id, row.watched_at]);
      }));
    },

    async markMovieWatched(userId: string, movieId: number): Promise<string> {
      const { error: insertError } = await args.userClient
        .from('watched_movies')
        .upsert(
          { movie_id: movieId, user_id: userId },
          { ignoreDuplicates: true, onConflict: 'user_id,movie_id' },
        );

      if (insertError) {
        throwSupabaseError(insertError);
      }

      // An ignored duplicate returns no row, so read back the date that stands.
      const { data, error } = await args.userClient
        .from('watched_movies')
        .select('watched_at')
        .eq('user_id', userId)
        .eq('movie_id', movieId)
        .single();

      if (error) {
        throwSupabaseError(error);
      }

      return data.watched_at;
    },

    async unmarkMovieWatched(userId: string, movieId: number): Promise<void> {
      const { error } = await args.userClient
        .from('watched_movies')
        .delete()
        .eq('user_id', userId)
        .eq('movie_id', movieId);

      if (error) {
        throwSupabaseError(error);
      }
    },
  };
}
