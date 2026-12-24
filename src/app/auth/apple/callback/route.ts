import type { NextRequest } from 'next/server';

import {
  clearAppleFlowCookie,
  readAppleFlow,
  type AppleFlow,
} from '../../../../lib/auth/apple';
import { sanitizeNextPath } from '../../../../lib/auth/cookies';
import {
  clearNewAppleAccountCookie,
  isUnclaimedAppleAccount,
  NEW_APPLE_ACCOUNT_PATH,
  setNewAppleAccountCookie,
} from '../../../../lib/auth/new-apple-account';
import { createPkceAuthClient } from '../../../../lib/auth/pkce';
import { redirectWithSignInError, seeOther } from '../../../../lib/auth/redirects';
import { setAuthCookies } from '../../../../lib/auth/session';

async function finishAppleSignIn(request: NextRequest, flow: AppleFlow | null) {
  const nextPath = flow?.nextPath ?? sanitizeNextPath(null);
  const failure = flow?.connecting ? 'apple-connect-failed' : 'apple-failed';
  const params = request.nextUrl.searchParams;

  // Supabase refuses to make a new account, so this Apple account matches none.
  if (params.get('error_code') === 'signup_disabled') {
    return redirectWithSignInError(request, 'apple-not-connected', nextPath, { connectApple: true });
  }

  if (params.get('error_code') === 'identity_already_exists') {
    return redirectWithSignInError(request, 'apple-in-use', nextPath);
  }

  const code = params.get('code');

  if (!flow || !code) {
    // Never the description or the code: either could identify someone.
    console.warn('Apple sign-in did not finish.', {
      startedInThisBrowser: Boolean(flow),
      errorCode: params.get('error_code') ?? params.get('error'),
    });

    return redirectWithSignInError(request, failure, nextPath);
  }

  try {
    const { client } = createPkceAuthClient(flow.verifier);
    const { data, error } = await client.auth.exchangeCodeForSession(code);

    if (error || !data.session) {
      console.warn('Apple sign-in could not be completed.', { errorCode: error?.code });

      return redirectWithSignInError(request, failure, nextPath);
    }

    if (await isUnclaimedAppleAccount(data.session.user)) {
      const response = seeOther(request, NEW_APPLE_ACCOUNT_PATH);

      setNewAppleAccountCookie(response, {
        refreshToken: data.session.refresh_token,
        nextPath,
      });

      return response;
    }

    const response = seeOther(request, nextPath);

    setAuthCookies(response, {
      accessToken: data.session.access_token,
      refreshToken: data.session.refresh_token,
      expiresIn: data.session.expires_in,
    });
    clearNewAppleAccountCookie(response);

    return response;
  } catch (error) {
    // Includes not being able to tell whether the account is new: signing in
    // anyway could leave the person with two accounts.
    console.error('Apple sign-in could not be completed.', error);

    return redirectWithSignInError(request, 'auth-unavailable', nextPath);
  }
}

/** Where Apple sign-in returns to, by way of Supabase. */
export async function GET(request: NextRequest) {
  const response = await finishAppleSignIn(request, readAppleFlow(request.cookies));

  clearAppleFlowCookie(response);

  return response;
}
