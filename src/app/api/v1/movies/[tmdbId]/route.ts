import { NextResponse } from 'next/server';

import { apiError, handleDomainError } from '../../../../../lib/api/response';
import { resolveBearerIdentity } from '../../../../../lib/auth/bearer-identity';
import { createServerSupabaseServiceRoleClient } from '../../../../../lib/supabase/server';
import { createSupabaseWatchlistRepository } from '../../../../../lib/supabase/watchlist';
import {
  getMoviePageDetails,
  TMDbEnvironmentError,
  TMDbRequestError,
} from '../../../../../lib/tmdb/client';
import { getMovieListState } from '../../../../../lib/watchlist';

/** The largest id the `movies.tmdb_id` integer column can hold. */
const MAX_TMDB_ID = 2_147_483_647;

/**
 * Everything the movie page shows: TMDb's details, which of the caller's lists
 * the movie is on, and their own watched mark. The details are not stored.
 *
 * Auth: `Authorization: Bearer <access-token>` only; no cookies, no refresh.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ tmdbId: string }> },
): Promise<NextResponse> {
  const identity = await resolveBearerIdentity(request);

  if (!identity) {
    return apiError('Unauthorized.', 401);
  }

  const { tmdbId: rawTmdbId } = await params;
  const tmdbId = Number(rawTmdbId);

  if (!/^\d+$/.test(rawTmdbId) || tmdbId <= 0 || tmdbId > MAX_TMDB_ID) {
    return apiError('A valid movie id is required.', 400);
  }

  try {
    const [movie, state] = await Promise.all([
      getMoviePageDetails(tmdbId),
      getMovieListState({
        repository: createSupabaseWatchlistRepository({
          userClient: identity.userClient,
          adminClient: createServerSupabaseServiceRoleClient(),
        }),
        tmdbId,
        userId: identity.user.id,
      }),
    ]);

    return NextResponse.json({ movie, ...state });
  } catch (error) {
    if (error instanceof TMDbEnvironmentError) {
      return apiError('Movie details are unavailable until TMDb is configured.', 503);
    }

    if (error instanceof TMDbRequestError) {
      return apiError(error.message, error.status);
    }

    return handleDomainError(error);
  }
}
