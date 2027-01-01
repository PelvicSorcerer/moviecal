import { NextResponse, type NextRequest } from 'next/server';

import { authenticateApiRequest } from '../auth/session';
import { createServerSupabaseClient } from '../supabase/server';
import { answerSeatNotesRequest, type SeatNotesOperation } from './seat-notes';

/** `withSeatNotesBearer` for the website: the person comes from the session cookies, never a bearer token. */
export async function withSeatNotesCookies(
  request: NextRequest,
  operation: SeatNotesOperation,
): Promise<NextResponse> {
  const auth = await authenticateApiRequest(request);

  if (auth instanceof NextResponse) return auth;

  const response = await answerSeatNotesRequest({
    createUserClient: () => createServerSupabaseClient(auth.accessToken),
    userId: auth.user.id,
  }, request, operation);
  auth.applyAuthCookies(response);

  return response;
}
