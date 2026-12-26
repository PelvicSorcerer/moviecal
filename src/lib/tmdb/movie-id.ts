/** The largest id the `movies.tmdb_id` integer column can hold. */
const MAX_TMDB_ID = 2_147_483_647;

/** Reads a TMDb movie id from an address, or null when it cannot be one. */
export function parseMovieId(value: string): number | null {
  const tmdbId = Number(value);

  return /^\d+$/.test(value) && tmdbId > 0 && tmdbId <= MAX_TMDB_ID ? tmdbId : null;
}
