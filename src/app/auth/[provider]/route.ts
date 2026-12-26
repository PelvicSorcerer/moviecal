import { notFound } from 'next/navigation';
import { NextResponse } from 'next/server';

import { sanitizeNextPath } from '../../../lib/auth/cookies';
import { getGoogleClient, redirectToGoogle } from '../../../lib/auth/google';
import { isSocialProvider } from '../../../lib/auth/providers';
import { redirectWithSignInError, seeOther } from '../../../lib/auth/redirects';
import { isProviderAvailable, setFlowCookie, startProviderSignIn } from '../../../lib/auth/social-flow';
import { E2E_USER, isE2ETestModeEnabled, setE2EAuthCookie } from '../../../lib/e2e/fixtures';

/**
 * Starts signing in by sending the browser to Apple's or Google's page. With
 * `connect`, the sign-in shows which account to connect that other one to.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ provider: string }> },
) {
  const { provider } = await params;

  if (!isSocialProvider(provider)) {
    notFound();
  }

  const formData = await request.formData();
  const connect = formData.get('connect');
  const thenConnect = isSocialProvider(connect) && connect !== provider ? connect : null;
  const nextPath = sanitizeNextPath(formData.get('next')?.toString());

  if (isE2ETestModeEnabled()) {
    const response = seeOther(request, nextPath);

    setE2EAuthCookie(response, E2E_USER);

    return response;
  }

  // Checked here as well as on the page, which may have been open for a while.
  if (!(await isProviderAvailable(provider))) {
    return redirectWithSignInError(request, `${provider}-unavailable`, nextPath, { connect: thenConnect });
  }

  const google = provider === 'google' ? getGoogleClient() : null;

  if (google) {
    return redirectToGoogle(request, google, { nextPath, thenConnect });
  }

  const started = await startProviderSignIn(request, provider);

  if (!started) {
    return redirectWithSignInError(request, `${provider}-failed`, nextPath, { connect: thenConnect });
  }

  const response = NextResponse.redirect(started.url, 303);

  setFlowCookie(response, provider, { verifier: started.verifier, nextPath, connecting: false, thenConnect });

  return response;
}
