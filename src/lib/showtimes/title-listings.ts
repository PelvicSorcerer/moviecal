import type { ShowtimesQuery } from './shared';

/**
 * Whether a movie that API Cinéma lists by title, without a TMDb id, is the one asked
 * about. A title alone never says so, because another movie can have it.
 */

/** A movie at the source that has the title asked for. */
export interface TitleListing {
  /** The source's own id. */
  id: string | null;
  /** In minutes, as the theater gives it. */
  runtime: number | null;
  tmdbId: number | null;
  year: number | null;
}

/** Every movie with one title that has showtimes ahead. */
export interface TitleAnswer {
  /** Whether the source gave all it has. */
  isComplete: boolean;
  listings: TitleListing[];
}

export type MovieByTitle = Pick<ShowtimesQuery['movie'], 'releaseDate' | 'runtime' | 'title' | 'tmdbId'>;

export interface TitleVerdict {
  /** The source's ids for this movie. */
  ids: string[];
  /** There can be more of this movie than `ids` says. */
  isUncertain: boolean;
  /** The source's ids that are certainly another movie's. */
  otherIds: string[];
}

/** A movie can have a listing for each way theaters write its title. */
const MAX_LISTINGS = 3;
/** How long before or after its release a title is taken to be the new movie's. */
const NEW_MOVIE_DAYS = 90;
/** Theaters often round, or count in some of the trailers. */
const RUNTIME_MARGIN_MINUTES = 15;

/** Only a new movie can be told by its title, so looking up any other is no use. */
export function isNewMovie({ releaseDate }: Pick<MovieByTitle, 'releaseDate'>, date: string): boolean {
  return Math.abs(Date.parse(date) - Date.parse(releaseDate ?? '')) / 86_400_000 <= NEW_MOVIE_DAYS;
}

/**
 * Call it only when a theater is known to list the title without a TMDb id. The title
 * counts for a new movie that also plays under its TMDb id, with no other movie of that
 * title playing, and when the year and length the theater gives don't speak against it.
 */
export function judgeListings(movie: MovieByTitle, date: string, { isComplete, listings }: TitleAnswer): TitleVerdict {
  const releaseYear = Number(movie.releaseDate?.slice(0, 4)) || null;
  const identified = listings.filter(({ tmdbId }) => tmdbId !== null);
  const unidentified = listings.filter(({ tmdbId }) => tmdbId === null).map(({ id, runtime, year }) => {
    const yearFits = year === null || releaseYear === null ? null : Math.abs(year - releaseYear) <= 1;
    const lengthFits = runtime === null || !movie.runtime
      ? null : Math.abs(runtime - movie.runtime) <= RUNTIME_MARGIN_MINUTES;

    return { id, lengthFits, yearFits };
  });
  const others = unidentified.filter(({ yearFits }) => yearFits === false);
  // A wrong length alone can be the theater's mistake. And next to another movie with the
  // title, a listing that says nothing about itself can be either.
  const fitting = unidentified.filter(({ id, lengthFits, yearFits }) =>
    id !== null && yearFits !== false && lengthFits !== false
    && !(others.length > 0 && yearFits === null && lengthFits === null));
  const isThisMovie = isComplete
    && fitting.length <= MAX_LISTINGS
    && isNewMovie(movie, date)
    && identified.length > 0
    && identified.every(({ tmdbId }) => tmdbId === movie.tmdbId);
  const ids = isThisMovie ? fitting.flatMap(({ id }) => id ?? []) : [];

  return {
    ids,
    // Without any listing, the source contradicts the theater that has one.
    isUncertain: !isComplete || unidentified.length === 0 || ids.length + others.length < unidentified.length,
    otherIds: others.flatMap(({ id }) => id ?? []),
  };
}
