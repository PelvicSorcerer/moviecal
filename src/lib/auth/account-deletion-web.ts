import type { User } from '@supabase/supabase-js';
import { NextResponse, type NextRequest } from 'next/server';

import { deleteAccount, type AppleAccess } from './account-deletion';
import type { AppleProof } from './apple-tokens';
import { discardUnclaimedUser } from './new-social-account';
import { createPkceAuthClient } from './pkce';
import { seeOther } from './redirects';
import { clearAuthCookies } from './session';
import {
  isProviderAvailable,
  setFlowCookie,
  startProviderSignIn,
  type SocialFlow,
} from './social-flow';

export const ACCOUNT_PATH = '/settings/account';
export const ACCOUNT_DELETED_PATH = '/account-deleted';

/** Why an account was not deleted, explained on the account page. */
export type AccountDeletionProblem =
  | 'apple-different'
  | 'apple-unavailable'
  | 'apple-unfinished'
  | 'failed';

export function backToAccountPage(request: Request, problem: AccountDeletionProblem): NextResponse {
  return seeOther(request, `${ACCOUNT_PATH}?error=${problem}`);
}

/** Signs the browser out and says that the account is gone. */
export function accountDeletedResponse(
  request: Request,
  user: User,
  appleAccess: AppleAccess,
): NextResponse {
  const query = new URLSearchParams({ apple: appleAccess });

  if (user.identities?.some(({ provider }) => provider === 'google')) {
    query.set('google', 'connected');
  }

  const response = seeOther(request, `${ACCOUNT_DELETED_PATH}?${query}`);

  clearAuthCookies(response);

  return response;
}

/** `user` must be the person asking, as the auth server returned them. */
export async function deleteAccountAndSignOut(
  request: Request,
  user: User,
  appleProof: AppleProof | null,
): Promise<NextResponse> {
  try {
    const result = await deleteAccount(user, appleProof);

    return result.deleted
      ? accountDeletedResponse(request, user, result.appleAccess)
      : backToAccountPage(request, 'apple-different');
  } catch (error) {
    console.error('Could not delete an account.', error);

    return backToAccountPage(request, 'failed');
  }
}

/**
 * Sends the person through Apple once more, which gives a fresh token that can be
 * revoked. Nothing is deleted until they return as the same moviecal account.
 */
export async function confirmDeletionWithApple(
  request: Request,
  userId: string,
): Promise<NextResponse> {
  const started = (await isProviderAvailable('apple'))
    ? await startProviderSignIn(request, 'apple')
    : null;

  if (!started) {
    return backToAccountPage(request, 'apple-unavailable');
  }

  const response = NextResponse.redirect(started.url, 303);

  setFlowCookie(response, 'apple', {
    verifier: started.verifier,
    nextPath: ACCOUNT_PATH,
    connecting: false,
    thenConnect: null,
    deletingUserId: userId,
  });

  return response;
}

/** Apple's return from `confirmDeletionWithApple`. Never signs anyone in. */
export async function finishDeletionWithApple(
  request: NextRequest,
  { verifier }: SocialFlow,
  deletingUserId: string,
): Promise<NextResponse> {
  const params = request.nextUrl.searchParams;
  const code = params.get('code');

  // Supabase refuses to make a new account, so this Apple account matches none.
  if (params.get('error_code') === 'signup_disabled') {
    return backToAccountPage(request, 'apple-different');
  }

  if (!code) {
    return backToAccountPage(request, 'apple-unfinished');
  }

  try {
    const { data, error } = await createPkceAuthClient(verifier).client.auth
      .exchangeCodeForSession(code);

    if (error || !data.session) {
      console.warn('Apple could not confirm deleting an account.', { errorCode: error?.code });

      return backToAccountPage(request, 'apple-unfinished');
    }

    const { user, provider_refresh_token: websiteRefreshToken } = data.session;

    if (user.id !== deletingUserId) {
      // Removes the account only if this sign-in just made it.
      await discardUnclaimedUser(user, deletingUserId);

      return backToAccountPage(request, 'apple-different');
    }

    return await deleteAccountAndSignOut(
      request,
      user,
      websiteRefreshToken ? { websiteRefreshToken } : null,
    );
  } catch (error) {
    console.error('Could not finish deleting an account.', error);

    return backToAccountPage(request, 'failed');
  }
}
