import type { NextRequest } from 'next/server';

import { sanitizeNextPath } from '../../../../lib/auth/cookies';
import {
  clearNewAppleAccountCookie,
  keepNewAppleAccount,
  readNewAppleAccount,
} from '../../../../lib/auth/new-apple-account';
import { redirectWithSignInError, seeOther } from '../../../../lib/auth/redirects';
import { setAuthCookies } from '../../../../lib/auth/session';
import { E2E_USER, isE2ETestModeEnabled, setE2EAuthCookie } from '../../../../lib/e2e/fixtures';

async function createAccount(request: NextRequest) {
  const account = readNewAppleAccount(request.cookies);

  if (!account) {
    return redirectWithSignInError(request, 'apple-failed', sanitizeNextPath(null));
  }

  if (isE2ETestModeEnabled()) {
    const response = seeOther(request, account.nextPath);

    setE2EAuthCookie(response, E2E_USER);

    return response;
  }

  try {
    const session = await keepNewAppleAccount(account);

    if (!session) {
      return redirectWithSignInError(request, 'apple-failed', account.nextPath);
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

/** Keeps the account that a first Apple sign-in made, and signs in to it. */
export async function POST(request: NextRequest) {
  const response = await createAccount(request);

  clearNewAppleAccountCookie(response);

  return response;
}
