import { NextResponse } from 'next/server';

import {
  isE2ETestModeEnabled,
  searchE2EMovieCatalog,
} from '../../../../lib/e2e/fixtures';
import {
  searchMoviesPage,
  TMDbEnvironmentError,
  TMDbRequestError,
  type MovieSearchPage,
} from '../../../../lib/tmdb/client';
import {
  CLOSE_TITLE,
  isSameTitle,
  searchNearTitles,
  titleCloseness,
} from '../../../../lib/movie-title';
import { apiError, handleDomainError } from '../../../../lib/api/response';

/**
 * Add films with nearly the same title when the text as typed found little, so
 * "The Time Bandits" still finds Time Bandits.
 */
async function withNearTitles(query: string, found: MovieSearchPage): Promise<MovieSearchPage> {
  if (found.page !== 1 || found.totalPages > 1
    || found.results.some((movie) => isSameTitle(movie.title, query))) {
    return found;
  }

  // The typed search worked, so a failure here only means there is nothing to add.
  const near = await searchNearTitles(
    query,
    found.results,
    async (looser) => (await searchMoviesPage(looser)).results,
  ).catch(() => []);
  const ranked = near
    .map((movie) => ({ movie, closeness: titleCloseness(query, movie.title) }))
    .sort((a, b) => b.closeness - a.closeness);
  const pick = (isClose: boolean) => ranked
    .filter(({ closeness }) => closeness >= CLOSE_TITLE === isClose)
    .map(({ movie }) => movie);
  const results = [
    ...pick(true),
    ...found.results,
    ...(found.results.length === 0 ? pick(false) : []),
  ];

  return results.length === found.results.length
    ? found
    : { results, page: 1, totalPages: 1, totalResults: results.length };
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const query = searchParams.get('q')?.trim() ?? '';

  if (!query) {
    return apiError('Search query "q" is required.', 400);
  }

  const rawPage = searchParams.get('page');
  const page = rawPage === null ? 1 : Number(rawPage);

  if ((rawPage !== null && !/^\d+$/.test(rawPage))
    || !Number.isInteger(page) || page < 1 || page > 500) {
    return apiError('Page must be an integer between 1 and 500.', 400);
  }

  try {
    if (isE2ETestModeEnabled()) {
      try {
        const results = searchE2EMovieCatalog(query);

        return NextResponse.json({
          results: page === 1 ? results : [], page, totalPages: 1, totalResults: results.length,
        });
      } catch (error) {
        return apiError(
          error instanceof Error ? error.message : 'Movie search is unavailable right now.',
          503,
        );
      }
    }

    const results = await withNearTitles(query, await searchMoviesPage(query, page));

    return NextResponse.json(results);
  } catch (error) {
    if (error instanceof TMDbEnvironmentError) {
      return apiError('Movie search is unavailable until TMDb is configured.', 503);
    }

    if (error instanceof TMDbRequestError) {
      return apiError(error.message, error.status, error.code);
    }

    return handleDomainError(error);
  }
}
