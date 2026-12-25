/**
 * Matching one line of a pasted list against TMDb, shared by the website's route
 * and `/api/v1`. Server only: it calls TMDb with the server's key.
 */
import { normalizeTitle, searchNearTitles } from '../movie-title';
import { searchMovieCandidates } from '../tmdb/client';
import {
  matchImportQuery,
  splitTrailingYear,
  WELL_KNOWN_VOTES,
  type ImportMatch,
  type RankableMovie,
} from './import';

/** Settle on a film from `results`, searching more loosely unless one is clearly meant. */
async function matchOrSearchNear(
  title: string,
  year: number | null,
  results: RankableMovie[],
): Promise<ImportMatch> {
  const match = matchImportQuery({ title, year }, results);
  const film = results.find((movie) => movie.tmdbId === match.confidentId);

  // A little-known film may share its title with a slip for a famous one.
  if (film && (year !== null || (film.voteCount ?? 0) >= WELL_KNOWN_VOTES)) {
    return match;
  }

  const near = await searchNearTitles(title, results, (query) => searchMovieCandidates(query));

  return matchImportQuery({ title, year }, results, near);
}

export async function findMatch(title: string, year: number | null): Promise<ImportMatch> {
  if (year !== null) {
    const sameYearResults = await searchMovieCandidates(title, year);
    const sameYear = matchImportQuery({ title, year }, sameYearResults);

    if (sameYear.confidentId !== null) {
      return sameYear;
    }

    // The year may be one off, or wrong, so look again without it.
    const seen = new Set(sameYearResults.map((movie) => movie.tmdbId));
    const anyYearResults = await searchMovieCandidates(title);

    return matchOrSearchNear(title, year, [
      ...sameYearResults,
      ...anyYearResults.filter((movie) => !seen.has(movie.tmdbId)),
    ]);
  }

  const results = await searchMovieCandidates(title);
  const split = splitTrailingYear(title);
  const isExact = results.some((movie) => normalizeTitle(movie.title) === normalizeTitle(title));

  // "Alien 1979": the number was a year, unless a film is really called that.
  return split && !isExact
    ? findMatch(split.title, split.year)
    : matchOrSearchNear(title, year, results);
}
