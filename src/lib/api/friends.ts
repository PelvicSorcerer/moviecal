import { NextResponse, after } from 'next/server';

import { resolveBearerIdentity } from '../auth/bearer-identity';
import { FriendsError, type FriendsRepository } from '../friends';
import type { PlanNews } from '../friends/plan-news';
import type { FriendPlansRepository } from '../friends/plan-types';
import { sendPlanNews } from '../notifications/send-plan-news';
import { createSupabaseFriendPlansRepository } from '../supabase/friend-plans';
import { createSupabaseFriendsRepository } from '../supabase/friends';
import { createServerSupabaseServiceRoleClient } from '../supabase/server';
import { apiError, handleDomainError } from './response';

/** Tells people on their phones once the request has been answered. Never fails. */
function notifyLater(news: PlanNews | null): void {
  try {
    if (news) after(() => sendPlanNews(news));
  } catch (error) {
    console.error('Could not schedule notifications about a movie plan.', error);
  }
}

/**
 * Runs one friends endpoint for the person the bearer token belongs to. Nothing
 * in a request can name another person or a circle.
 */
export async function withFriendsActor(
  request: Request,
  operation: (actor: {
    notify: (news: PlanNews | null) => void;
    plans: FriendPlansRepository;
    repository: FriendsRepository;
    userId: string;
  }) => Promise<NextResponse>,
): Promise<NextResponse> {
  const identity = await resolveBearerIdentity(request);

  if (!identity) {
    return apiError('Unauthorized.', 401);
  }

  try {
    const clients = {
      adminClient: createServerSupabaseServiceRoleClient(),
      userClient: identity.userClient,
    };

    return await operation({
      notify: notifyLater,
      plans: createSupabaseFriendPlansRepository(clients),
      repository: createSupabaseFriendsRepository(clients),
      userId: identity.user.id,
    });
  } catch (error) {
    if (error instanceof FriendsError) {
      return NextResponse.json(
        { code: error.code, error: error.message },
        { status: error.status },
      );
    }

    return handleDomainError(error);
  }
}

/** The fields of a JSON body, none of them checked. An unreadable body has none. */
export async function readBodyFields(request: Request): Promise<Record<string, unknown>> {
  const body: unknown = await request.json().catch(() => null);

  return typeof body === 'object' && body !== null ? { ...body } : {};
}
