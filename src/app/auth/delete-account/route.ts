import { NextResponse, type NextRequest } from 'next/server';

import {
  ACCOUNT_PATH,
  accountDeletedResponse,
  backToAccountPage,
  confirmDeletionWithApple,
  deleteAccountAndSignOut,
} from '../../../lib/auth/account-deletion-web';
import { readAuthTokens } from '../../../lib/auth/cookies';
import { seeOther } from '../../../lib/auth/redirects';
import { clearAuthCookies, resolveAuthTokens, setAuthCookies } from '../../../lib/auth/session';
import { clearE2ECalendarToken } from '../../../lib/e2e/calendar-token-state';
import { hasE2EAuthenticatedSession, readE2EUser } from '../../../lib/e2e/fixtures';
import { isSameOriginRequest } from '../../../lib/request-origin';

/**
 * Deletes the signed-in person's own account. Someone who uses Apple goes there
 * first, unless they choose `apple=skip`.
 */
export async function POST(request: NextRequest) {
  // The session cookies are not sent from other sites, but they are from other
  // addresses on the same domain.
  if (!isSameOriginRequest(request.headers)) {
    return new NextResponse('Open the Account page on moviecal to delete your account.', { status: 403 });
  }

  const skipApple = (await request.formData()).get('apple') === 'skip';

  if (hasE2EAuthenticatedSession(request.cookies)) {
    clearE2ECalendarToken(request.cookies);

    return accountDeletedResponse(request, readE2EUser(request.cookies), 'none');
  }

  try {
    const { user, refreshedSession, shouldClearCookies } = await resolveAuthTokens(
      readAuthTokens(request.cookies),
    );

    if (!user) {
      const response = seeOther(request, `/sign-in?next=${encodeURIComponent(ACCOUNT_PATH)}`);

      if (shouldClearCookies) {
        clearAuthCookies(response);
      }

      return response;
    }

    const usesApple = user.identities?.some(({ provider }) => provider === 'apple');

    if (!usesApple || skipApple) {
      return await deleteAccountAndSignOut(request, user, null);
    }

    const response = await confirmDeletionWithApple(request, user.id);

    // The old refresh token is used up, and they may come back without deleting.
    if (refreshedSession) {
      setAuthCookies(response, refreshedSession);
    }

    return response;
  } catch (error) {
    console.error('Could not start deleting an account.', error);

    return backToAccountPage(request, 'failed');
  }
}
