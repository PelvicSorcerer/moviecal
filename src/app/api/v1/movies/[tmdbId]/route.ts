import { NextResponse } from 'next/server';

import { apiError, handleDomainError } from '../../../../../lib/api/response';
import { resolveBearerIdentity } from '../../../../../lib/auth/bearer-identity';
import { listFriendsForMovie } from '../../../../../lib/friends';
import { readTheaterStatus } from '../../../../../lib/showtimes/theater-status';
import { createSupabaseFriendsRepository } from '../../../../../lib/supabase/friends';
import { createServerSupabaseServiceRoleClient } from '../../../../../lib/supabase/server';
import { loadTheaterCheck } from '../../../../../lib/supabase/theater-checks';
import { createSupabaseWatchlistRepository } from '../../../../../lib/supabase/watchlist';
import {
  getMoviePageDetails,
  TMDbEnvironmentError,
  TMDbRequestError,
} from '../../../../../lib/tmdb/client';
import { parseMovieId } from '../../../../../lib/tmdb/movie-id';
import { getMovieListState } from '../../../../../lib/watchlist';

/**
 * Everything the movie page shows: TMDb's details, which of the caller's lists
 * the movie is on, their own watched mark, and the friends who want to see it too.
 * The details are not stored. `friends` and `friendCircles` are left out for someone
 * in no circle, and when that part fails, so that the rest still loads.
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

  const tmdbId = parseMovieId((await params).tmdbId);

  if (tmdbId === null) {
    return apiError('A valid movie id is required.', 400);
  }

  try {
    const clients = {
      adminClient: createServerSupabaseServiceRoleClient(),
      userClient: identity.userClient,
    };
    const repository = createSupabaseWatchlistRepository(clients);
    const userId = identity.user.id;
    const [movie, theaterCheck, state, friends] = await Promise.all([
      getMoviePageDetails(tmdbId),
      loadTheaterCheck(clients.adminClient),
      getMovieListState({ repository, tmdbId, userId }),
      listFriendsForMovie({
        findMovieId: async () => (await repository.findMovieByTmdbId(tmdbId))?.id ?? null,
        repository: createSupabaseFriendsRepository(clients),
        userId,
      }).catch(() => {
        console.error('[friends] Could not read who wants to see a movie.');

        return undefined;
      }),
    ]);

    return NextResponse.json({
      movie: { ...movie, theaterStatus: readTheaterStatus(movie, theaterCheck) },
      ...state,
      ...friends,
    });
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
