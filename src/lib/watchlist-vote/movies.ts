import { mayHaveShowtimes } from '../showtimes/shared';
import { readGenres, readRuntimeMinutes } from '../tmdb/client';
import { mapWatchlistMovieRow, type WatchlistMovieRow, type WatchlistRow } from '../watchlist';
import { hasLeftTheaters } from '../watchlist-view';
import type { MoviePlaces, OfferedMovie, RankedMovie } from './types';

/** How many movies a vote offers at a time. */
export const MOVIES_AT_A_TIME = 8;

interface ListedMovie {
  addedAt: string;
  id: string;
  movie: ReturnType<typeof mapWatchlistMovieRow>;
}

/**
 * Whether a movie is out and no longer in theaters, as far as its dates tell: its run
 * is probably over, or it can't have showtimes now, like one that went straight to
 * streaming. MOV-686 replaces this estimate with what is really playing.
 */
function canBeWatchedAtHome(movie: ListedMovie['movie'], today: string): boolean {
  return movie.releaseDate !== null && movie.releaseDate <= today
    && (hasLeftTheaters({ movie }, today) || !mayHaveShowtimes(movie, today));
}

/**
 * The order movies are offered in: by their place in the order people made for the
 * list, then those without one, the longest on the list first.
 */
function compareForVote(places: MoviePlaces, left: ListedMovie, right: ListedMovie): number {
  const positionOf = ({ movie }: ListedMovie) =>
    places.get(movie.id)?.position ?? Number.MAX_SAFE_INTEGER;

  return positionOf(left) - positionOf(right)
    || Date.parse(left.addedAt) - Date.parse(right.addedAt)
    || left.id.localeCompare(right.id);
}

/**
 * The next movies to vote on, best first: out, probably not in theaters any more,
 * watched by none of the people voting, and not offered before. Empty when none are left.
 */
export function chooseMovies({ items, offeredTmdbIds, places, watchedMovieIds }: {
  items: WatchlistRow[];
  offeredTmdbIds: ReadonlySet<number>;
  places: MoviePlaces;
  /** Movies that anyone voting has watched. */
  watchedMovieIds: ReadonlySet<number>;
}): WatchlistMovieRow[] {
  const today = new Date().toISOString().slice(0, 10);

  return items
    .flatMap(({ added_at: addedAt, id, movie: row }) =>
      (row ? [{ addedAt, id, movie: mapWatchlistMovieRow(row), row }] : []))
    .filter(({ movie }) => canBeWatchedAtHome(movie, today)
      && !watchedMovieIds.has(movie.id) && !offeredTmdbIds.has(movie.tmdbId))
    .sort((left, right) => compareForVote(places, left, right))
    .slice(0, MOVIES_AT_A_TIME)
    .map(({ row }) => row);
}

/**
 * The result, best first: movies nobody turned down, then the most yes, then the
 * order they were offered in, which is the order given.
 */
export function rankMovies(
  offered: RankedMovie[],
): { movies: RankedMovie[]; nothingSuitsEveryone: boolean } {
  return {
    movies: [...offered].sort((left, right) =>
      Number(left.no > 0) - Number(right.no > 0) || right.yes - left.yes),
    nothingSuitsEveryone: offered.every(({ no }) => no > 0),
  };
}

export const toOfferedMovie = (row: WatchlistMovieRow, places: MoviePlaces): OfferedMovie => ({
  genres: readGenres(row.raw_json),
  movie: mapWatchlistMovieRow(row),
  place: places.get(row.id) ?? null,
  runtimeMinutes: readRuntimeMinutes(row.raw_json),
});
