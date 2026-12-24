import type { NextRequest } from 'next/server';

import { sanitizeNextPath } from '../../../../lib/auth/cookies';
import { createPkceAuthClient } from '../../../../lib/auth/pkce';
import { redirectWithSignInError, seeOther } from '../../../../lib/auth/redirects';
import { setAuthCookies } from '../../../../lib/auth/session';
import {
  CHECK_EMAIL_PATH,
  clearPendingSignUpCookie,
  readPendingSignUp,
} from '../../../../lib/auth/sign-up';
import { E2E_USER, isE2ETestModeEnabled, setE2EAuthCookie } from '../../../../lib/e2e/fixtures';
import { SupabaseEnvironmentError } from '../../../../lib/supabase/env';

async function exchangeCode(code: string, verifier: string) {
  try {
    const { data, error } = await createPkceAuthClient(verifier).client.auth.exchangeCodeForSession(code);

    if (error) {
      // Expected when the link is opened more than a few minutes after signing up.
      console.warn('A confirmed address was not signed in.', { errorCode: error.code });
    }

    return data.session;
  } catch (error) {
    if (error instanceof SupabaseEnvironmentError) {
      return null;
    }

    throw error;
  }
}

/** Where the emailed link returns to, once Supabase has confirmed the address. */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const nextPath = sanitizeNextPath(params.get('next'));
  const code = params.get('code');
  const pending = readPendingSignUp(request.cookies);

  // The link was already used, or is too old.
  if (!code) {
    return pending
      ? seeOther(request, `${CHECK_EMAIL_PATH}?notice=expired`)
      : redirectWithSignInError(request, 'confirm-link-expired', nextPath);
  }

  if (isE2ETestModeEnabled() && pending) {
    const response = seeOther(request, nextPath);

    setE2EAuthCookie(response, E2E_USER);
    clearPendingSignUpCookie(response);

    return response;
  }

  const session = pending?.verifier ? await exchangeCode(code, pending.verifier) : null;
  const response = seeOther(
    request,
    session ? nextPath : `/sign-in?confirmed=1&next=${encodeURIComponent(nextPath)}`,
  );

  if (session) {
    setAuthCookies(response, {
      accessToken: session.access_token,
      refreshToken: session.refresh_token,
      expiresIn: session.expires_in,
    });
  }

  clearPendingSignUpCookie(response);

  return response;
}
