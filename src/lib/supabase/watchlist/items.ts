import type { NormalizedMovieDetail } from '../../tmdb/client';
import type { ServerSupabaseClient } from '../server';
import { loadTheaterCheck } from '../theater-checks';
import type { WatchlistMovieRow, WatchlistRow } from '../../watchlist';
import {
  throwSupabaseError,
  trackedMovieSelect,
  watchlistItemSelect,
} from './shared';

export function assertWatchlistMovieRow(data: unknown): WatchlistMovieRow {
  if (
    typeof data !== 'object' ||
    data === null ||
    typeof (data as { id?: unknown }).id !== 'number' ||
    typeof (data as { tmdb_id?: unknown }).tmdb_id !== 'number' ||
    typeof (data as { title?: unknown }).title !== 'string' ||
    !(
      typeof (data as { release_date?: unknown }).release_date === 'string' ||
      (data as { release_date?: unknown }).release_date === null
    ) ||
    typeof (data as { updated_at?: unknown }).updated_at !== 'string'
  ) {
    throw new Error('Supabase returned an invalid movie row.');
  }

  return data as WatchlistMovieRow;
}

export function assertWatchlistRow(data: unknown): WatchlistRow {
  if (
    typeof data !== 'object' ||
    data === null ||
    typeof (data as { id?: unknown }).id !== 'string' ||
    typeof (data as { added_at?: unknown }).added_at !== 'string'
  ) {
    throw new Error('Supabase returned an invalid watchlist row.');
  }

  const { movie: movieValue, placed_at, placed_roughly, position } = data as {
    movie?: unknown;
    placed_at?: string | null;
    placed_roughly?: boolean;
    position?: number | null;
  };

  return {
    id: (data as { id: string }).id,
    added_at: (data as { added_at: string }).added_at,
    movie: movieValue as WatchlistMovieRow | null,
    placed_at,
    placed_roughly,
    position,
  };
}

export function assertWatchlistRows(data: unknown): WatchlistRow[] {
  if (!Array.isArray(data)) {
    throw new Error('Supabase returned an invalid watchlist response.');
  }

  return data.map(assertWatchlistRow);
}

export function assertTrackedMovieRows(data: unknown): WatchlistMovieRow[] {
  if (!Array.isArray(data)) {
    throw new Error('Supabase returned an invalid tracked movies response.');
  }

  const uniqueMovies = new Map<number, WatchlistMovieRow>();

  for (const row of data) {
    if (typeof row !== 'object' || row === null) {
      throw new Error('Supabase returned an invalid tracked movie row.');
    }

    const movieValue = (row as { movie?: unknown }).movie;

    if (movieValue === null || movieValue === undefined) {
      continue;
    }

    const movie = assertWatchlistMovieRow(movieValue);
    uniqueMovies.set(movie.tmdb_id, movie);
  }

  return [...uniqueMovies.values()];
}

export function createItemsAggregate(args: {
  adminClient: ServerSupabaseClient;
  userClient: ServerSupabaseClient;
}) {
  async function withTheaterCheck(row: WatchlistRow): Promise<WatchlistRow> {
    return row.movie
      ? { ...row, movie: { ...row.movie, theater_check: await loadTheaterCheck(args.adminClient) } }
      : row;
  }

  return {
    async deleteItemByIdForWatchlist(
      watchlistId: string,
      itemId: string,
    ): Promise<boolean> {
      const { data, error } = await args.adminClient
        .from('watchlist_items')
        .delete()
        .eq('id', itemId)
        .eq('watchlist_id', watchlistId)
        .select('id')
        .maybeSingle();

      if (error) {
        throwSupabaseError(error);
      }

      return Boolean(data);
    },

    async findItemByMovieIdForWatchlist(
      watchlistId: string,
      movieId: number,
    ): Promise<WatchlistRow | null> {
      const { data, error } = await args.adminClient
        .from('watchlist_items')
        .select(watchlistItemSelect)
        .eq('watchlist_id', watchlistId)
        .eq('movie_id', movieId)
        .maybeSingle();

      if (error) {
        throwSupabaseError(error);
      }

      return data ? withTheaterCheck(assertWatchlistRow(data)) : null;
    },

    async insertItemForWatchlist(
      watchlistId: string,
      movieId: number,
    ): Promise<{ errorCode: string | null; row: WatchlistRow | null }> {
      const { data, error } = await args.adminClient
        .from('watchlist_items')
        .insert({
          watchlist_id: watchlistId,
          movie_id: movieId,
        })
        .select(watchlistItemSelect)
        .single();

      if (error) {
        return {
          row: null,
          errorCode: error.code ?? null,
        };
      }

      return {
        row: await withTheaterCheck(assertWatchlistRow(data)),
        errorCode: null,
      };
    },

    async listItemsForWatchlist(watchlistId: string): Promise<WatchlistRow[]> {
      const { data, error } = await args.adminClient
        .from('watchlist_items')
        .select(watchlistItemSelect)
        .eq('watchlist_id', watchlistId)
        .order('added_at', { ascending: false });

      if (error) {
        throwSupabaseError(error);
      }

      return Promise.all(assertWatchlistRows(data).map(withTheaterCheck));
    },

    async listSavedMovies(
      watchlistId: string,
    ): Promise<Array<{ itemId: string; tmdbId: number }>> {
      const { data, error } = await args.adminClient
        .from('watchlist_items')
        .select('id, movie:movies!watchlist_items_movie_id_fkey (tmdb_id)')
        .eq('watchlist_id', watchlistId)
        .order('added_at', { ascending: false });

      if (error) {
        throwSupabaseError(error);
      }

      return data.flatMap(({ id, movie }) => (
        movie ? [{ itemId: id, tmdbId: movie.tmdb_id }] : []
      ));
    },

    async findMovieByTmdbId(tmdbId: number): Promise<WatchlistMovieRow | null> {
      const { data, error } = await args.adminClient
        .from('movies')
        .select('id, tmdb_id, title, release_date, raw_json, updated_at')
        .eq('tmdb_id', tmdbId)
        .maybeSingle();

      if (error) {
        throwSupabaseError(error);
      }

      return data === null ? null : assertWatchlistMovieRow(data);
    },

    async listTrackedMovies(): Promise<WatchlistMovieRow[]> {
      const { data, error } = await args.adminClient
        .from('watchlist_items')
        .select(trackedMovieSelect);

      if (error) {
        throwSupabaseError(error);
      }

      return assertTrackedMovieRows(data);
    },

    async upsertMovie(detail: NormalizedMovieDetail): Promise<{ id: number }> {
      const { data, error } = await args.adminClient
        .from('movies')
        .upsert(
          {
            tmdb_id: detail.tmdbId,
            title: detail.title,
            release_date: detail.releaseDate,
            raw_json: detail.rawJson,
            updated_at: new Date().toISOString(),
          },
          {
            onConflict: 'tmdb_id',
          },
        )
        .select('id')
        .single();

      if (error || !data) {
        throwSupabaseError(error);
      }

      return { id: data.id };
    },
  };
}
