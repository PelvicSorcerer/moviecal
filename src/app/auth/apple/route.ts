import { NextResponse } from 'next/server';

import {
  APPLE_CALLBACK_PATH,
  isAppleSignInAvailable,
  setAppleFlowCookie,
} from '../../../lib/auth/apple';
import { sanitizeNextPath } from '../../../lib/auth/cookies';
import { createPkceAuthClient } from '../../../lib/auth/pkce';
import { redirectWithSignInError, seeOther } from '../../../lib/auth/redirects';
import { E2E_USER, isE2ETestModeEnabled, setE2EAuthCookie } from '../../../lib/e2e/fixtures';

/** Starts signing in with Apple by sending the browser to Apple's page. */
export async function POST(request: Request) {
  const formData = await request.formData();
  const nextPath = sanitizeNextPath(formData.get('next')?.toString());

  if (isE2ETestModeEnabled()) {
    const response = seeOther(request, nextPath);

    setE2EAuthCookie(response, E2E_USER);

    return response;
  }

  // Checked here as well as on the page, which may have been open for a while.
  if (!(await isAppleSignInAvailable())) {
    return redirectWithSignInError(request, 'apple-unavailable', nextPath);
  }

  const { client, readVerifier } = createPkceAuthClient();
  const { data, error } = await client.auth.signInWithOAuth({
    provider: 'apple',
    options: {
      redirectTo: new URL(APPLE_CALLBACK_PATH, request.url).toString(),
      skipBrowserRedirect: true,
    },
  });
  const verifier = readVerifier();

  if (error || !data.url || !verifier) {
    return redirectWithSignInError(request, 'apple-failed', nextPath);
  }

  const response = NextResponse.redirect(data.url, 303);

  setAppleFlowCookie(response, { verifier, nextPath, connecting: false });

  return response;
}
