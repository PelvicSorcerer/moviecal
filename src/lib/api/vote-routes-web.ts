import { NextResponse, type NextRequest } from 'next/server';

import { authenticateApiRequest } from '../auth/session';
import { createServerSupabaseClient } from '../supabase/server';
import { answerVotes, createVoteRoutes } from './vote-routes';

/**
 * For the website: the person is whoever the session cookies belong to. Never takes a
 * bearer token.
 */
export const webVoteRoutes = createVoteRoutes(async (request: NextRequest, operation) => {
  const auth = await authenticateApiRequest(request);

  if (auth instanceof NextResponse) {
    return auth;
  }

  const response = await answerVotes(createServerSupabaseClient(auth.accessToken), operation);
  auth.applyAuthCookies(response);

  return response;
});
