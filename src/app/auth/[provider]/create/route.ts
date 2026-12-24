import { notFound } from 'next/navigation';
import type { NextRequest } from 'next/server';

import { sanitizeNextPath } from '../../../../lib/auth/cookies';
import {
  clearNewAccountCookie,
  keepNewAccount,
  readNewAccount,
} from '../../../../lib/auth/new-social-account';
import { isSocialProvider, type SocialProvider } from '../../../../lib/auth/providers';
import { redirectWithSignInError, seeOther } from '../../../../lib/auth/redirects';
import { setAuthCookies } from '../../../../lib/auth/session';
import { E2E_USER, isE2ETestModeEnabled, setE2EAuthCookie } from '../../../../lib/e2e/fixtures';

async function createAccount(request: NextRequest, provider: SocialProvider) {
  const account = readNewAccount(request.cookies, provider);

  if (!account) {
    return redirectWithSignInError(request, `${provider}-failed`, sanitizeNextPath(null));
  }

  if (isE2ETestModeEnabled()) {
    const response = seeOther(request, account.nextPath);

    setE2EAuthCookie(response, E2E_USER);

    return response;
  }

  try {
    const session = await keepNewAccount(account);

    if (!session) {
      return redirectWithSignInError(request, `${provider}-failed`, account.nextPath);
    }

    const response = seeOther(request, account.nextPath);

    setAuthCookies(response, {
      accessToken: session.access_token,
      refreshToken: session.refresh_token,
      expiresIn: session.expires_in,
    });

    return response;
  } catch (error) {
    console.error('Could not finish creating an account.', error);

    return redirectWithSignInError(request, 'auth-unavailable', account.nextPath);
  }
}

/** Keeps the account that a first Apple or Google sign-in made, and signs in to it. */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ provider: string }> },
) {
  const { provider } = await params;

  if (!isSocialProvider(provider)) {
    notFound();
  }

  const response = await createAccount(request, provider);

  clearNewAccountCookie(response, provider);

  return response;
}
