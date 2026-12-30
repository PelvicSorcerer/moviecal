import { NextResponse, type NextRequest } from 'next/server';

import { authenticateApiRequest } from '../auth/session';
import { createServerSupabaseClient } from '../supabase/server';
import { answerZipRequest, type ZipOperation } from './home-zip';

/** `withZipBearer` for the website: the person comes from the session cookies, never a bearer token. */
export async function withZipCookies(
  request: NextRequest,
  operation: ZipOperation,
): Promise<NextResponse> {
  const auth = await authenticateApiRequest(request);

  if (auth instanceof NextResponse) {
    return auth;
  }

  const response = await answerZipRequest({
    createUserClient: () => createServerSupabaseClient(auth.accessToken),
    userId: auth.user.id,
  }, request, operation);
  auth.applyAuthCookies(response);

  return response;
}
