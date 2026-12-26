import type { Session } from '@supabase/supabase-js';
import { notFound } from 'next/navigation';
import { NextResponse, type NextRequest } from 'next/server';

import { finishDeletionWithApple } from '../../../../lib/auth/account-deletion-web';
import { connectProvider } from '../../../../lib/auth/connect-provider';
import { sanitizeNextPath } from '../../../../lib/auth/cookies';
import { exchangeGoogleCode, getGoogleClient } from '../../../../lib/auth/google';
import {
  clearNewAccountCookie,
  isUnclaimedAccount,
  newAccountPath,
  setNewAccountCookie,
} from '../../../../lib/auth/new-social-account';
import { createPkceAuthClient, type PkceAuthClient } from '../../../../lib/auth/pkce';
import { isSocialProvider, type SocialProvider } from '../../../../lib/auth/providers';
import { redirectWithSignInError, seeOther, type SignInError } from '../../../../lib/auth/redirects';
import { setAuthCookies } from '../../../../lib/auth/session';
import { clearFlowCookie, readFlow, type SocialFlow } from '../../../../lib/auth/social-flow';

function failureOf(provider: SocialProvider, flow: SocialFlow | null): SignInError {
  return flow?.connecting ? `${provider}-connect-failed` : `${provider}-failed`;
}

/** The answer for the refusals that have their own message. */
function refusalRedirect(
  request: NextRequest,
  provider: SocialProvider,
  flow: SocialFlow | null,
  errorCode: string | null | undefined,
): NextResponse | null {
  const nextPath = flow?.nextPath ?? sanitizeNextPath(null);
  const thenConnect = flow?.thenConnect ?? null;

  // Supabase refuses to make a new account, so this account matches none.
  if (errorCode === 'signup_disabled') {
    return thenConnect
      ? redirectWithSignInError(request, `${provider}-no-account`, nextPath, { connect: thenConnect })
      : redirectWithSignInError(request, `${provider}-not-connected`, nextPath, { connect: provider });
  }

  if (errorCode === 'identity_already_exists') {
    return redirectWithSignInError(request, `${provider}-in-use`, nextPath);
  }

  return null;
}

/** Signs in, or connects, with what came back. Returns a redirect when refused. */
type Exchange = () => Promise<{ pkce: PkceAuthClient; session: Session } | NextResponse>;

function refused(
  request: NextRequest,
  provider: SocialProvider,
  flow: SocialFlow,
  errorCode: string | undefined,
): NextResponse {
  console.warn('A sign-in could not be completed.', { provider, errorCode });

  return refusalRedirect(request, provider, flow, errorCode)
    ?? redirectWithSignInError(request, failureOf(provider, flow), flow.nextPath, { connect: flow.thenConnect });
}

/** Apple, and Google until it has its own settings: Supabase sends back a code. */
function supabaseExchange(request: NextRequest, provider: SocialProvider, flow: SocialFlow, code: string): Exchange {
  return async () => {
    const pkce = createPkceAuthClient(flow.verifier);
    const { data, error } = await pkce.client.auth.exchangeCodeForSession(code);

    return error || !data.session
      ? refused(request, provider, flow, error?.code)
      : { pkce, session: data.session };
  };
}

/** Google returning straight here: its code buys an ID token for Supabase. */
function googleExchange(request: NextRequest, flow: SocialFlow, code: string): Exchange {
  return async () => {
    const google = getGoogleClient();
    const { nonce, refreshToken } = flow.direct!;
    const tokens = google
      && await exchangeGoogleCode(request, google, { code, verifier: flow.verifier, nonce });

    if (!tokens) {
      return refused(request, 'google', flow, undefined);
    }

    const pkce = createPkceAuthClient();
    const credentials = {
      provider: 'google',
      token: tokens.idToken,
      access_token: tokens.accessToken,
      nonce,
    };

    if (flow.connecting) {
      const resumed = await pkce.client.auth.refreshSession({ refresh_token: refreshToken ?? '' });

      if (!refreshToken || resumed.error) {
        return refused(request, 'google', flow, resumed.error?.code);
      }
    }

    const { data, error } = flow.connecting
      ? await pkce.client.auth.linkIdentity(credentials)
      : await pkce.client.auth.signInWithIdToken(credentials);

    return error || !data.session
      ? refused(request, 'google', flow, error?.code)
      : { pkce, session: data.session };
  };
}

async function finishSignIn(
  request: NextRequest,
  provider: SocialProvider,
  flow: SocialFlow | null,
) {
  const nextPath = flow?.nextPath ?? sanitizeNextPath(null);
  const thenConnect = flow?.thenConnect ?? null;
  const params = request.nextUrl.searchParams;
  const direct = provider === 'google' ? flow?.direct : undefined;

  // A direct return learns of refusals from Supabase, never from its address.
  const refusal = direct ? null : refusalRedirect(request, provider, flow, params.get('error_code'));

  if (refusal) {
    return refusal;
  }

  const code = params.get('code');
  const stateMatches = !direct || params.get('state') === direct.state;

  if (!flow || !code || !stateMatches) {
    // Never the description or the code: either could identify someone.
    console.warn('A sign-in did not finish.', {
      provider,
      startedInThisBrowser: Boolean(flow) && stateMatches,
      errorCode: params.get('error_code') ?? params.get('error'),
    });

    return redirectWithSignInError(request, failureOf(provider, flow), nextPath, { connect: thenConnect });
  }

  try {
    const exchange = direct
      ? googleExchange(request, flow, code)
      : supabaseExchange(request, provider, flow, code);
    const result = await exchange();

    if (result instanceof NextResponse) {
      return result;
    }

    const { pkce, session } = result;
    const unclaimed = await isUnclaimedAccount(session.user);

    if (thenConnect) {
      return unclaimed
        ? redirectWithSignInError(request, `${provider}-no-account`, nextPath, { connect: thenConnect })
        : await connectProvider(request, pkce, {
          userId: session.user.id,
          provider: thenConnect,
          nextPath,
        });
    }

    if (unclaimed) {
      const response = seeOther(request, newAccountPath(provider));

      setNewAccountCookie(response, provider, {
        refreshToken: session.refresh_token,
        nextPath,
      });

      return response;
    }

    const response = seeOther(request, nextPath);

    setAuthCookies(response, {
      accessToken: session.access_token,
      refreshToken: session.refresh_token,
      expiresIn: session.expires_in,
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

/** Where Apple and Google return to, by way of Supabase or, for Google, directly. */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ provider: string }> },
) {
  const { provider } = await params;

  if (!isSocialProvider(provider)) {
    notFound();
  }

  const flow = readFlow(request.cookies, provider);
  const response = provider === 'apple' && flow?.deletingUserId
    ? await finishDeletionWithApple(request, flow, flow.deletingUserId)
    : await finishSignIn(request, provider, flow);

  clearFlowCookie(response, provider);

  return response;
}
