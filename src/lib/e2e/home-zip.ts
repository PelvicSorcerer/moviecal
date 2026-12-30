import { NextResponse, type NextRequest } from 'next/server';

import { createAccessTokenCookieOptions, createExpiredCookieOptions } from '../auth/cookies';
import { E2E_COOKIE_MAX_AGE_SECONDS, E2E_HOME_ZIP_COOKIE } from './fixtures';

/** Answers for the home ZIP code in browser tests, which keep it in a cookie. */
export async function answerE2EHomeZip(request: NextRequest): Promise<NextResponse> {
  if (request.method === 'GET') {
    return NextResponse.json({ zip: request.cookies.get(E2E_HOME_ZIP_COOKIE)?.value || null });
  }

  if (request.method === 'DELETE') {
    const response = new NextResponse(null, { status: 204 });
    response.cookies.set(E2E_HOME_ZIP_COOKIE, '', createExpiredCookieOptions());
    return response;
  }

  const { zip } = await request.json() as { zip: string };
  const response = NextResponse.json({ zip });
  response.cookies.set(E2E_HOME_ZIP_COOKIE, zip, createAccessTokenCookieOptions(E2E_COOKIE_MAX_AGE_SECONDS));
  return response;
}
