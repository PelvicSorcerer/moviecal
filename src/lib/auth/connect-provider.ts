import type { SupabaseClient } from '@supabase/supabase-js';
import { NextResponse, type NextRequest } from 'next/server';

import type { Database } from '../supabase/database';
import { getGoogleClient, redirectToGoogle } from './google';
import {
  clearNewAccountCookie,
  discardNewAccount,
  readNewAccount,
  type DiscardResult,
} from './new-social-account';
import type { SocialProvider } from './providers';
import { redirectWithSignInError, type SignInError } from './redirects';
import { callbackPath, setFlowCookie } from './social-flow';

function discardError(
  result: Exclude<DiscardResult, 'discarded'>,
  provider: SocialProvider,
): SignInError {
  switch (result) {
    case 'expired':
      return `${provider}-failed`;
    case 'in-use':
      return `${provider}-in-use`;
    case 'failed':
      return 'auth-unavailable';
  }
}

/**
 * Sends the browser to Apple or Google to connect that account to the moviecal
 * account the person just proved is theirs, which `client` is signed in to. The
 * session is only handed over once that is done, so a failure can be explained
 * on the sign-in page. If the Apple or Google account just made a new, unused
 * moviecal account, that one is removed first.
 */
export async function connectProvider(
  request: NextRequest,
  { client, readVerifier }: { client: SupabaseClient<Database>; readVerifier(): string | null },
  { userId, provider, nextPath }: { userId: string; provider: SocialProvider; nextPath: string },
): Promise<NextResponse> {
  const newAccount = readNewAccount(request.cookies, provider);
  const discarded = newAccount ? await discardNewAccount(newAccount, userId) : 'discarded';

  if (discarded !== 'discarded') {
    const response = redirectWithSignInError(request, discardError(discarded, provider), nextPath);

    clearNewAccountCookie(response, provider);

    return response;
  }

  const google = provider === 'google' ? getGoogleClient() : null;

  if (google) {
    // Google is connected when it returns, so the cookie has to carry the proof.
    const { data } = await client.auth.getSession();

    if (!data.session) {
      console.warn('Could not start connecting an account.', { provider });

      const response = redirectWithSignInError(request, `${provider}-connect-failed`, nextPath);

      clearNewAccountCookie(response, provider);

      return response;
    }

    const response = redirectToGoogle(request, google, {
      nextPath,
      connectRefreshToken: data.session.refresh_token,
    });

    clearNewAccountCookie(response, provider);

    return response;
  }

  const { data, error } = await client.auth.linkIdentity({
    provider,
    options: {
      redirectTo: new URL(callbackPath(provider), request.url).toString(),
      skipBrowserRedirect: true,
    },
  });
  const verifier = readVerifier();

  if (error || !data.url || !verifier) {
    console.warn('Could not start connecting an account.', { provider, errorCode: error?.code });

    const response = redirectWithSignInError(request, `${provider}-connect-failed`, nextPath);

    clearNewAccountCookie(response, provider);

    return response;
  }

  const response = NextResponse.redirect(data.url, 303);

  clearNewAccountCookie(response, provider);
  setFlowCookie(response, provider, { verifier, nextPath, connecting: true, thenConnect: null });

  return response;
}
