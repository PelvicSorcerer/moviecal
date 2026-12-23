import { NextResponse, type NextRequest } from 'next/server';

import { apiError, handleDomainError } from '../../../../../lib/api/response';
import { authenticateApiRequest } from '../../../../../lib/auth/session';
import {
  findE2EWatchlist,
  getE2EPersonalWatchlistId,
  hasE2EAuthenticatedSession,
  readE2EUser,
  setE2EWatchedCookie,
  setE2EWatchlistItemWatched,
} from '../../../../../lib/e2e/fixtures';
import {
  createServerSupabaseClient,
  createServerSupabaseServiceRoleClient,
} from '../../../../../lib/supabase/server';
import { createSupabaseWatchlistRepository } from '../../../../../lib/supabase/watchlist';
import { setWatchlistItemWatched } from '../../../../../lib/watchlist';

interface RouteContext {
  params: Promise<{ id: string }>;
}

async function setWatched(
  request: NextRequest,
  context: RouteContext,
  watched: boolean,
): Promise<NextResponse> {
  const auth = await authenticateApiRequest(request);

  if (auth instanceof NextResponse) {
    return auth;
  }

  const { id } = await context.params;
  const watchlistId = request.nextUrl.searchParams.get('watchlist_id')?.trim() || null;

  if (hasE2EAuthenticatedSession(request.cookies)) {
    const targetWatchlistId = watchlistId
      ?? getE2EPersonalWatchlistId(readE2EUser(request.cookies).id);

    if (!findE2EWatchlist(request.cookies, targetWatchlistId)) {
      return apiError('Watchlist not found.', 404);
    }

    const result = setE2EWatchlistItemWatched(
      request.cookies,
      targetWatchlistId,
      id,
      watched,
    );

    if (!result) {
      return apiError('Watchlist item not found.', 404);
    }

    const response = NextResponse.json({ id, watchedAt: result.watchedAt });
    setE2EWatchedCookie(response, result.watchedByUser);

    return response;
  }

  let response: NextResponse;

  try {
    const watchedAt = await setWatchlistItemWatched({
      actorUserId: auth.user.id,
      itemId: id,
      repository: createSupabaseWatchlistRepository({
        userClient: createServerSupabaseClient(auth.accessToken),
        adminClient: createServerSupabaseServiceRoleClient(),
      }),
      watched,
      watchlistId,
    });

    response = NextResponse.json({ id, watchedAt });
  } catch (error) {
    response = handleDomainError(error);
  }

  auth.applyAuthCookies(response);

  return response;
}

/** Marks the item's movie as watched for the signed-in user. */
export async function PUT(request: NextRequest, context: RouteContext) {
  return setWatched(request, context, true);
}

/** Marks the item's movie as unwatched for the signed-in user. */
export async function DELETE(request: NextRequest, context: RouteContext) {
  return setWatched(request, context, false);
}
