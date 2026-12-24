import { notFound } from 'next/navigation';
import type { NextRequest } from 'next/server';

import { connectProvider } from '../../../../lib/auth/connect-provider';
import { sanitizeNextPath } from '../../../../lib/auth/cookies';
import {
  clearNewAccountCookie,
  isUnclaimedAccount,
  newAccountPath,
  setNewAccountCookie,
} from '../../../../lib/auth/new-social-account';
import { createPkceAuthClient } from '../../../../lib/auth/pkce';
import { isSocialProvider, type SocialProvider } from '../../../../lib/auth/providers';
import { redirectWithSignInError, seeOther } from '../../../../lib/auth/redirects';
import { setAuthCookies } from '../../../../lib/auth/session';
import { clearFlowCookie, readFlow, type SocialFlow } from '../../../../lib/auth/social-flow';

async function finishSignIn(
  request: NextRequest,
  provider: SocialProvider,
  flow: SocialFlow | null,
) {
  const nextPath = flow?.nextPath ?? sanitizeNextPath(null);
  const failure = flow?.connecting ? `${provider}-connect-failed` as const : `${provider}-failed` as const;
  const thenConnect = flow?.thenConnect ?? null;
  const params = request.nextUrl.searchParams;

  // Supabase refuses to make a new account, so this account matches none.
  if (params.get('error_code') === 'signup_disabled') {
    return thenConnect
      ? redirectWithSignInError(request, `${provider}-no-account`, nextPath, { connect: thenConnect })
      : redirectWithSignInError(request, `${provider}-not-connected`, nextPath, { connect: provider });
  }

  if (params.get('error_code') === 'identity_already_exists') {
    return redirectWithSignInError(request, `${provider}-in-use`, nextPath);
  }

  const code = params.get('code');

  if (!flow || !code) {
    // Never the description or the code: either could identify someone.
    console.warn('A sign-in did not finish.', {
      provider,
      startedInThisBrowser: Boolean(flow),
      errorCode: params.get('error_code') ?? params.get('error'),
    });

    return redirectWithSignInError(request, failure, nextPath, { connect: thenConnect });
  }

  try {
    const pkce = createPkceAuthClient(flow.verifier);
    const { data, error } = await pkce.client.auth.exchangeCodeForSession(code);

    if (error || !data.session) {
      console.warn('A sign-in could not be completed.', { provider, errorCode: error?.code });

      return redirectWithSignInError(request, failure, nextPath, { connect: thenConnect });
    }

    const unclaimed = await isUnclaimedAccount(data.session.user);

    if (thenConnect) {
      return unclaimed
        ? redirectWithSignInError(request, `${provider}-no-account`, nextPath, { connect: thenConnect })
        : await connectProvider(request, pkce, {
          userId: data.session.user.id,
          provider: thenConnect,
          nextPath,
        });
    }

    if (unclaimed) {
      const response = seeOther(request, newAccountPath(provider));

      setNewAccountCookie(response, provider, {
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
    clearNewAccountCookie(response, provider);

    return response;
  } catch (error) {
    // Includes not being able to tell whether the account is new: signing in
    // anyway could leave the person with two accounts.
    console.error('A sign-in could not be completed.', error);

    return redirectWithSignInError(request, 'auth-unavailable', nextPath, { connect: thenConnect });
  }
}

/** Where Apple and Google return to, by way of Supabase. */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ provider: string }> },
) {
  const { provider } = await params;

  if (!isSocialProvider(provider)) {
    notFound();
  }

  const response = await finishSignIn(request, provider, readFlow(request.cookies, provider));

  clearFlowCookie(response, provider);

  return response;
}
