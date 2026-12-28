import { NextResponse, type NextRequest } from 'next/server';

import { isAuthorizedCronRequest } from '../../../../lib/cron/authorize';
import { CronEnvironmentError } from '../../../../lib/cron/env';
import { runRefreshPipeline } from '../../../../lib/release-refresh';
import {
  createServerSupabaseServiceRoleClient,
} from '../../../../lib/supabase/server';
import { createSupabaseWatchlistRepository } from '../../../../lib/supabase/watchlist';
import { getFreshMovieDetails } from '../../../../lib/tmdb/client';
import { TMDbEnvironmentError } from '../../../../lib/tmdb/env';
import { apiError, handleDomainError } from '../../../../lib/api/response';

function createRefreshRepository() {
  const adminClient = createServerSupabaseServiceRoleClient();

  return createSupabaseWatchlistRepository({
    adminClient,
    userClient: adminClient,
  });
}

async function handleRefreshRequest(request: NextRequest) {
  try {
    if (!isAuthorizedCronRequest(request)) {
      return apiError('Unauthorized.', 401);
    }

    const result = await runRefreshPipeline({
      getMovieDetails: (tmdbId) => getFreshMovieDetails(tmdbId),
      repository: createRefreshRepository(),
    });

    const {
      trackedMovies, refreshedMovies, failedMovies,
      changedMovies, unchangedMovies, releaseDateChanges,
    } = result;
    const summary = {
      trackedMovies, refreshedMovies, failedMovies,
      changedMovies, unchangedMovies, releaseDateChanges,
    };

    if (failedMovies > 0) {
      return NextResponse.json(
        {
          error: 'One or more movie refreshes failed.',
          ...summary,
        },
        { status: 502 },
      );
    }

    return NextResponse.json(summary);
  } catch (error) {
    if (error instanceof CronEnvironmentError) {
      return apiError('Release refresh is unavailable until cron auth is configured.', 503);
    }

    if (error instanceof TMDbEnvironmentError) {
      return apiError('Release refresh is unavailable until TMDb is configured.', 503);
    }

    return handleDomainError(error);
  }
}

export async function GET(request: NextRequest) {
  return handleRefreshRequest(request);
}

export async function POST(request: NextRequest) {
  return handleRefreshRequest(request);
}
