import { NextResponse } from 'next/server';

import { apiError, handleDomainError } from '../../../../lib/api/response';
import { getE2EMoviePageDetails, isE2ETestModeEnabled } from '../../../../lib/e2e/fixtures';
import {
  getMoviePageDetails,
  TMDbEnvironmentError,
  TMDbRequestError,
} from '../../../../lib/tmdb/client';
import { parseMovieId } from '../../../../lib/tmdb/movie-id';

/**
 * TMDb's details of a movie, as the public movie page shows them, for a page that is
 * already open. Public like that page, and says nothing about anyone's lists.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ tmdbId: string }> },
): Promise<NextResponse> {
  const tmdbId = parseMovieId((await params).tmdbId);

  if (tmdbId === null) {
    return apiError('A valid movie id is required.', 400);
  }

  if (isE2ETestModeEnabled()) {
    const movie = getE2EMoviePageDetails(tmdbId);

    return movie ? NextResponse.json({ movie }) : apiError('Movie not found.', 404);
  }

  try {
    return NextResponse.json({ movie: await getMoviePageDetails(tmdbId) });
  } catch (error) {
    if (error instanceof TMDbEnvironmentError) {
      return apiError('Movie details are unavailable until TMDb is configured.', 503);
    }

    if (error instanceof TMDbRequestError) {
      return apiError(error.message, error.status, error.code);
    }

    return handleDomainError(error);
  }
}
