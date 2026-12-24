import type { NextRequest } from 'next/server';

import {
  clearAppleFlowCookie,
  createAppleAuthClient,
  readAppleFlow,
  type AppleFlow,
} from '../../../../lib/auth/apple';
import { sanitizeNextPath } from '../../../../lib/auth/cookies';
import { redirectWithSignInError, seeOther } from '../../../../lib/auth/redirects';
import { setAuthCookies } from '../../../../lib/auth/session';
import { SupabaseEnvironmentError } from '../../../../lib/supabase/env';

async function finishAppleSignIn(request: NextRequest, flow: AppleFlow | null) {
  const nextPath = flow?.nextPath ?? sanitizeNextPath(null);
  const failure = flow?.connecting ? 'apple-connect-failed' : 'apple-failed';
  const params = request.nextUrl.searchParams;

  // Supabase refuses to make a new account, so this Apple account matches none.
  if (params.get('error_code') === 'signup_disabled') {
    return redirectWithSignInError(request, 'apple-not-connected', nextPath, { connectApple: true });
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
    const { client } = createAppleAuthClient(flow.verifier);
    const { data, error } = await client.auth.exchangeCodeForSession(code);

    if (error || !data.session) {
      console.warn('Apple sign-in could not be completed.', { errorCode: error?.code });

      return redirectWithSignInError(request, failure, nextPath);
    }

    const response = seeOther(request, nextPath);

    setAuthCookies(response, {
      accessToken: data.session.access_token,
      refreshToken: data.session.refresh_token,
      expiresIn: data.session.expires_in,
    });

    return response;
  } catch (error) {
    if (error instanceof SupabaseEnvironmentError) {
      return redirectWithSignInError(request, 'auth-unavailable', nextPath);
    }

    throw error;
  }
}

/** Where Apple sign-in returns to, by way of Supabase. */
export async function GET(request: NextRequest) {
  const response = await finishAppleSignIn(request, readAppleFlow(request.cookies));

  clearAppleFlowCookie(response);

  return response;
}
