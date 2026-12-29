import { NextResponse, type NextRequest } from 'next/server';

import { authenticateApiRequest } from '../auth/session';
import { hasE2EAuthenticatedSession } from '../e2e/fixtures';
import { answerE2EListOrder } from '../e2e/list-order';
import { createServerSupabaseClient } from '../supabase/server';
import { answerListOrder, type ListOrderOperation } from './list-order';

/**
 * `withListOrderActor` for the website: the person comes from the session cookies,
 * never from a bearer token, and the list from `?watchlist_id=`. Without one it is a
 * list that doesn't exist, so a request that lost it can't change another list.
 */
export async function withListOrderWebActor(
  request: NextRequest,
  createOperation: (watchlistId: string, userId: string) => ListOrderOperation,
): Promise<NextResponse> {
  const auth = await authenticateApiRequest(request);

  if (auth instanceof NextResponse) {
    return auth;
  }

  const watchlistId = request.nextUrl.searchParams.get('watchlist_id')?.trim() ?? '';

  if (hasE2EAuthenticatedSession(request.cookies)) {
    return answerE2EListOrder(request, watchlistId);
  }

  const response = await answerListOrder({
    createUserClient: () => createServerSupabaseClient(auth.accessToken),
    operation: createOperation(watchlistId, auth.user.id),
    request,
    userId: auth.user.id,
    watchlistId,
  });
  auth.applyAuthCookies(response);

  return response;
}
