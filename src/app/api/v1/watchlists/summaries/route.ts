import { NextResponse } from 'next/server';

import { apiError, handleDomainError } from '../../../../../lib/api/response';
import { resolveBearerIdentity } from '../../../../../lib/auth/bearer-identity';
import { createServerSupabaseServiceRoleClient } from '../../../../../lib/supabase/server';
import { createSupabaseWatchlistRepository } from '../../../../../lib/supabase/watchlist';
import { listUserWatchlists, listWatchlistOverviewSummaries } from '../../../../../lib/watchlist';

/** What the Watchlists page says about each of the caller's lists. */
export async function GET(request: Request): Promise<NextResponse> {
  const identity = await resolveBearerIdentity(request);

  if (!identity) {
    return apiError('Unauthorized.', 401);
  }

  try {
    const repository = createSupabaseWatchlistRepository({
      userClient: identity.userClient,
      adminClient: createServerSupabaseServiceRoleClient(),
    });
    const userId = identity.user.id;
    // Only lists this caller can open are summarized.
    const watchlists = await listUserWatchlists({ repository, userId });
    const summaries = await listWatchlistOverviewSummaries({
      repository,
      today: new Date().toISOString().slice(0, 10),
      userId,
      watchlists,
    });

    return NextResponse.json({ summaries });
  } catch (error) {
    return handleDomainError(error);
  }
}
