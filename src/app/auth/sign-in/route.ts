import { NextResponse, type NextRequest } from 'next/server';

import {
  APPLE_CALLBACK_PATH,
  setAppleFlowCookie,
} from '../../../lib/auth/apple';
import { sanitizeNextPath } from '../../../lib/auth/cookies';
import {
  clearNewAppleAccountCookie,
  discardNewAppleAccount,
  readNewAppleAccount,
  type DiscardResult,
} from '../../../lib/auth/new-apple-account';
import { createPkceAuthClient } from '../../../lib/auth/pkce';
import { redirectWithSignInError, seeOther, type SignInError } from '../../../lib/auth/redirects';
import { CHECK_EMAIL_PATH, setPendingSignUpCookie } from '../../../lib/auth/sign-up';
import {
  findE2EUserByEmail,
  isE2ETestModeEnabled,
  setE2EAuthCookie,
} from '../../../lib/e2e/fixtures';
import { setAuthCookies } from '../../../lib/auth/session';
import { SupabaseEnvironmentError } from '../../../lib/supabase/env';
import { createServerSupabaseClient } from '../../../lib/supabase/server';

const discardErrors: Record<Exclude<DiscardResult, 'discarded'>, SignInError> = {
  expired: 'apple-failed',
  failed: 'auth-unavailable',
  'in-use': 'apple-in-use',
};

/**
 * The password was right, but the address was never confirmed. Offers the email
 * again instead of saying that the password is wrong.
 */
function askToConfirmEmail(request: NextRequest, email: string, nextPath: string): NextResponse {
  const response = seeOther(request, `${CHECK_EMAIL_PATH}?notice=unconfirmed`);

  setPendingSignUpCookie(response, { email, nextPath, verifier: null, sentAt: 0 });

  return response;
}

/**
 * Signs in with email and password, then sends the browser to Apple to connect
 * that Apple account. The session is only handed over once Apple is done, so a
 * failure can be explained on the sign-in page. If this Apple account just made
 * a new, unused moviecal account, that one is removed first.
 */
async function signInAndConnectApple(
  request: NextRequest,
  credentials: { email: string; password: string },
  nextPath: string,
): Promise<NextResponse> {
  const { client, readVerifier } = createPkceAuthClient();
  const { data: signedIn, error: signInError } = await client.auth.signInWithPassword(credentials);

  if (signInError?.code === 'email_not_confirmed') {
    return askToConfirmEmail(request, credentials.email, nextPath);
  }

  if (signInError || !signedIn.session) {
    return redirectWithSignInError(request, 'invalid-credentials', nextPath, { connectApple: true });
  }

  const newAccount = readNewAppleAccount(request.cookies);
  const discarded = newAccount
    ? await discardNewAppleAccount(newAccount, signedIn.session.user.id)
    : 'discarded';

  if (discarded !== 'discarded') {
    const response = redirectWithSignInError(request, discardErrors[discarded], nextPath);

    clearNewAppleAccountCookie(response);

    return response;
  }

  const { data, error } = await client.auth.linkIdentity({
    provider: 'apple',
    options: {
      redirectTo: new URL(APPLE_CALLBACK_PATH, request.url).toString(),
      skipBrowserRedirect: true,
    },
  });
  const verifier = readVerifier();

  if (error || !data.url || !verifier) {
    console.warn('Could not start connecting an Apple account.', { errorCode: error?.code });

    const response = redirectWithSignInError(request, 'apple-connect-failed', nextPath);

    clearNewAppleAccountCookie(response);

    return response;
  }

  const response = NextResponse.redirect(data.url, 303);

  clearNewAppleAccountCookie(response);
  setAppleFlowCookie(response, { verifier, nextPath, connecting: true });

  return response;
}

export async function POST(request: NextRequest) {
  const formData = await request.formData();
  const email = formData.get('email');
  const password = formData.get('password');
  const nextPath = sanitizeNextPath(formData.get('next')?.toString());
  const connectApple = formData.get('connect') === 'apple';

  if (typeof email !== 'string' || typeof password !== 'string' || !email || !password) {
    return redirectWithSignInError(request, 'missing-fields', nextPath, { connectApple });
  }

  if (isE2ETestModeEnabled()) {
    const e2eUser = findE2EUserByEmail(email);

    if (!e2eUser || password !== 'password123') {
      return redirectWithSignInError(request, 'invalid-credentials', nextPath);
    }

    const response = seeOther(request, nextPath);

    setE2EAuthCookie(response, e2eUser);

    return response;
  }

  try {
    if (connectApple) {
      return await signInAndConnectApple(request, { email, password }, nextPath);
    }

    const supabase = createServerSupabaseClient();
    const { data, error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });

    if (error?.code === 'email_not_confirmed') {
      return askToConfirmEmail(request, email, nextPath);
    }

    if (error || !data.session) {
      return redirectWithSignInError(request, 'invalid-credentials', nextPath);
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
