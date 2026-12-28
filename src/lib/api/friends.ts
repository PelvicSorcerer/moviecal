import { NextResponse, after } from 'next/server';

import { resolveBearerIdentity } from '../auth/bearer-identity';
import { FriendsError, type FriendsRepository } from '../friends';
import type { PlanNews } from '../friends/plan-news';
import type { FriendPlansRepository } from '../friends/plan-types';
import { sendPlanNews } from '../notifications/send-plan-news';
import { createSupabaseFriendPlansRepository } from '../supabase/friend-plans';
import { createSupabaseFriendsRepository } from '../supabase/friends';
import { createServerSupabaseServiceRoleClient, type ServerSupabaseClient } from '../supabase/server';
import { apiError, handleDomainError } from './response';

/** Tells people on their phones once the request has been answered. Never fails. */
function notifyLater(news: PlanNews | null): void {
  try {
    if (news) after(() => sendPlanNews(news));
  } catch (error) {
    console.error('Could not schedule notifications about a movie plan.', error);
  }
}

/** The person a request comes from, and what an endpoint needs to act for them. */
export interface FriendsActor {
  notify: (news: PlanNews | null) => void;
  plans: FriendPlansRepository;
  repository: FriendsRepository;
  userId: string;
}

export type FriendsOperation = (actor: FriendsActor) => Promise<NextResponse>;

/** `userId` must be who `userClient` is signed in as, checked by the caller. */
export function createFriendsActor(
  userId: string,
  userClient: ServerSupabaseClient,
): FriendsActor {
  const clients = { adminClient: createServerSupabaseServiceRoleClient(), userClient };

  return {
    notify: notifyLater,
    plans: createSupabaseFriendPlansRepository(clients),
    repository: createSupabaseFriendsRepository(clients),
    userId,
  };
}

/**
 * Runs one friends endpoint for the person the bearer token belongs to. Nothing in
 * a request can name another person. A circle's id in a path is only looked up among
 * that person's own circles (`src/lib/friends`), before anything else is done with it.
 */
export async function withFriendsActor(
  request: Request,
  operation: FriendsOperation,
): Promise<NextResponse> {
  const identity = await resolveBearerIdentity(request);

  if (!identity) {
    return apiError('Unauthorized.', 401);
  }

  return answerFriends(() => createFriendsActor(identity.user.id, identity.userClient), operation);
}

/** Runs the operation, and turns a refusal into an answer with its `code`. */
export async function answerFriends(
  createActor: () => FriendsActor,
  operation: FriendsOperation,
): Promise<NextResponse> {
  try {
    return await operation(createActor());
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
