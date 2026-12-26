import { NextResponse } from 'next/server';

import { readInviteToken } from '../../../../../lib/api/invite-token';
import { apiError, handleDomainError } from '../../../../../lib/api/response';
import { resolveBearerIdentity } from '../../../../../lib/auth/bearer-identity';
import { createServerSupabaseServiceRoleClient } from '../../../../../lib/supabase/server';
import { createSupabaseWatchlistRepository } from '../../../../../lib/supabase/watchlist';
import { previewWatchlistInvite } from '../../../../../lib/watchlist';

/**
 * Shows a signed-in link holder what they would join, without joining. It is a
 * POST only to keep the token out of the URL; it changes nothing.
 */
export async function POST(request: Request): Promise<NextResponse> {
  const identity = await resolveBearerIdentity(request);

  if (!identity) {
    return apiError('Unauthorized.', 401);
  }

  const token = await readInviteToken(request);

  try {
    return NextResponse.json(await previewWatchlistInvite({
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
