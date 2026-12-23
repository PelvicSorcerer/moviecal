import { NextResponse, type NextRequest } from 'next/server';

import { apiError, handleDomainError } from '../../../../../lib/api/response';
import { authenticateApiRequest } from '../../../../../lib/auth/session';
import {
  hasE2EAuthenticatedSession,
  searchE2EMovieCatalog,
} from '../../../../../lib/e2e/fixtures';
import {
  searchMovieCandidates,
  TMDbEnvironmentError,
  TMDbRequestError,
} from '../../../../../lib/tmdb/client';
import { normalizeTitle, searchNearTitles } from '../../../../../lib/movie-title';
import {
  matchImportQuery,
  splitTrailingYear,
  WELL_KNOWN_VOTES,
  type ImportMatch,
  type RankableMovie,
} from '../../../../../lib/watchlist/import';

const MAX_TITLE_LENGTH = 200;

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

async function findMatch(title: string, year: number | null): Promise<ImportMatch> {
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

/** Suggestions for one line of a pasted list: `?title=Heat&year=1995`. */
export async function GET(request: NextRequest) {
  const auth = await authenticateApiRequest(request);

  if (auth instanceof NextResponse) {
    return auth;
  }

  const respond = (response: NextResponse) => {
    auth.applyAuthCookies(response);
    return response;
  };
  const title = request.nextUrl.searchParams.get('title')?.trim() ?? '';
  const rawYear = request.nextUrl.searchParams.get('year');

  if (!title || title.length > MAX_TITLE_LENGTH) {
    return respond(apiError(`A title of up to ${MAX_TITLE_LENGTH} characters is required.`, 400));
  }

  if (rawYear !== null && !/^\d{4}$/.test(rawYear)) {
    return respond(apiError('Year must be four digits.', 400));
  }

  const year = rawYear === null ? null : Number(rawYear);

  try {
    if (hasE2EAuthenticatedSession(request.cookies)) {
      return NextResponse.json(matchImportQuery({ title, year }, searchE2EMovieCatalog(title)));
    }

    return respond(NextResponse.json(await findMatch(title, year)));
  } catch (error) {
    if (error instanceof TMDbEnvironmentError) {
      return respond(apiError('Movie search is unavailable until TMDb is configured.', 503));
    }

    if (error instanceof TMDbRequestError) {
      return respond(apiError(error.message, error.status));
    }

    return respond(handleDomainError(error));
  }
}
