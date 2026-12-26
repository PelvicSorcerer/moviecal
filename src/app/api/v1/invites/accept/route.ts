import { NextResponse } from 'next/server';

import { readInviteToken } from '../../../../../lib/api/invite-token';
import { apiError, handleDomainError } from '../../../../../lib/api/response';
import { resolveBearerIdentity } from '../../../../../lib/auth/bearer-identity';
import { createServerSupabaseServiceRoleClient } from '../../../../../lib/supabase/server';
import { createSupabaseWatchlistRepository } from '../../../../../lib/supabase/watchlist';
import { acceptWatchlistInvite } from '../../../../../lib/watchlist';

/**
 * Joins the bearer to the list behind an invite link, through the same atomic
 * operation as the cookie-session `/api/watchlist/invite/accept` route.
 */
export async function POST(request: Request): Promise<NextResponse> {
  const identity = await resolveBearerIdentity(request);

  if (!identity) {
    return apiError('Unauthorized.', 401);
  }

  const token = await readInviteToken(request);

  try {
    return NextResponse.json(await acceptWatchlistInvite({
      actorUserId: identity.user.id,
      repository: createSupabaseWatchlistRepository({
        userClient: identity.userClient,
        adminClient: createServerSupabaseServiceRoleClient(),
      }),
      token,
    }));
  } catch (error) {
    return handleDomainError(error);
  }
}
