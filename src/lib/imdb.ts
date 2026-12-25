/** IMDb's own movie id, such as tt1375666. TMDb movie details carry it. */
const IMDB_ID = /^tt\d{7,10}$/;

export function readImdbId(value: unknown): string | undefined {
  return typeof value === 'string' && IMDB_ID.test(value) ? value : undefined;
}

export function imdbMovieUrl(imdbId: string): string {
  return `https://www.imdb.com/title/${imdbId}/`;
}

/** Where to send someone when a movie's IMDb id cannot be had. */
export function imdbSearchUrl(title: string): string {
  return title
    ? `https://www.imdb.com/find/?s=tt&q=${encodeURIComponent(title)}`
    : 'https://www.imdb.com/';
}

/**
 * The link for a movie: straight to IMDb when its id is known, and otherwise
 * through our own route, which looks the id up when the link is opened.
 */
export function imdbLinkHref(movie: { imdbId?: string; title: string; tmdbId: number }): string {
  return movie.imdbId
    ? imdbMovieUrl(movie.imdbId)
    : `/api/movies/imdb/${movie.tmdbId}?title=${encodeURIComponent(movie.title)}`;
}
