import { NextResponse } from 'next/server';

import { apiError, handleDomainError } from '../../../../../../../../lib/api/response';
import { resolveBearerIdentity } from '../../../../../../../../lib/auth/bearer-identity';
import { createServerSupabaseServiceRoleClient } from '../../../../../../../../lib/supabase/server';
import { createSupabaseWatchlistRepository } from '../../../../../../../../lib/supabase/watchlist';
import {
  setWatchlistItemWatched,
  toUtcIsoString,
  WatchlistAccessError,
} from '../../../../../../../../lib/watchlist';

interface RouteContext {
  params: Promise<{ itemId: string; watchlistId: string }>;
}

async function setWatched(
  request: Request,
  context: RouteContext,
  watched: boolean,
): Promise<NextResponse> {
  const identity = await resolveBearerIdentity(request);

  if (!identity) {
    return apiError('Unauthorized.', 401);
  }

  const { itemId, watchlistId } = await context.params;

  try {
    const watchedAt = await setWatchlistItemWatched({
      actorUserId: identity.user.id,
      itemId,
      repository: createSupabaseWatchlistRepository({
        userClient: identity.userClient,
        adminClient: createServerSupabaseServiceRoleClient(),
      }),
      watched,
      watchlistId,
    });

    return NextResponse.json({
      id: itemId,
      watchedAt: watchedAt ? toUtcIsoString(watchedAt) : null,
    });
  } catch (error) {
    if (error instanceof WatchlistAccessError) {
      return apiError('Watchlist not found.', 404);
    }

    return handleDomainError(error);
  }
}

/** Marks the item's movie as watched for the bearer only. Read access is enough. */
export async function PUT(request: Request, context: RouteContext) {
  return setWatched(request, context, true);
}

/** Marks the item's movie as unwatched for the bearer only. */
export async function DELETE(request: Request, context: RouteContext) {
  return setWatched(request, context, false);
}
