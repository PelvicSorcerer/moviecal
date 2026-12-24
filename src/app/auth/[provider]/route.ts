import { notFound } from 'next/navigation';
import { NextResponse } from 'next/server';

import { sanitizeNextPath } from '../../../lib/auth/cookies';
import { createPkceAuthClient } from '../../../lib/auth/pkce';
import { isSocialProvider } from '../../../lib/auth/providers';
import { redirectWithSignInError, seeOther } from '../../../lib/auth/redirects';
import { callbackPath, isProviderAvailable, setFlowCookie } from '../../../lib/auth/social-flow';
import { E2E_USER, isE2ETestModeEnabled, setE2EAuthCookie } from '../../../lib/e2e/fixtures';

/** Starts signing in by sending the browser to the provider's page. */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ provider: string }> },
) {
  const { provider } = await params;

  if (!isSocialProvider(provider)) {
    notFound();
  }

  const formData = await request.formData();
  const nextPath = sanitizeNextPath(formData.get('next')?.toString());

  if (isE2ETestModeEnabled()) {
    const response = seeOther(request, nextPath);

    setE2EAuthCookie(response, E2E_USER);

    return response;
  }

  // Checked here as well as on the page, which may have been open for a while.
  if (!(await isProviderAvailable(provider))) {
    return redirectWithSignInError(request, `${provider}-unavailable`, nextPath);
  }

  const { client, readVerifier } = createPkceAuthClient();
  const { data, error } = await client.auth.signInWithOAuth({
    provider,
    options: {
      redirectTo: new URL(callbackPath(provider), request.url).toString(),
      skipBrowserRedirect: true,
    },
  });
  const verifier = readVerifier();

  if (error || !data.url || !verifier) {
    return redirectWithSignInError(request, `${provider}-failed`, nextPath);
  }

  const response = NextResponse.redirect(data.url, 303);

  setFlowCookie(response, provider, { verifier, nextPath, connecting: false });

  return response;
}
