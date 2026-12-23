/**
 * The address that opens a movie on Letterboxd, looked up by its TMDb id.
 * Without a trailing slash: that is the form checked on an iPhone, where it
 * opens the Letterboxd app.
 */
export function letterboxdMovieUrl(tmdbId: number): string {
  return `https://letterboxd.com/tmdb/${tmdbId}`;
}
