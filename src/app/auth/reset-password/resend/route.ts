import type { NextRequest } from 'next/server';

import {
  isPasswordResetOn,
  readPendingReset,
  requestPasswordReset,
  REQUEST_PATH,
  RESET_CHECK_EMAIL_PATH,
  setPendingResetCookie,
} from '../../../../lib/auth/password-reset';
import { seeOther } from '../../../../lib/auth/redirects';
import { mustWaitToResend } from '../../../../lib/auth/sign-up';
import { isE2ETestModeEnabled } from '../../../../lib/e2e/fixtures';

/** Sends the reset email again, to the address this browser asked about. */
export async function POST(request: NextRequest) {
  const pending = readPendingReset(request.cookies);

  if (!pending || !isPasswordResetOn()) {
    return seeOther(request, REQUEST_PATH);
  }

  if (mustWaitToResend(pending)) {
    return seeOther(request, `${RESET_CHECK_EMAIL_PATH}?notice=wait`);
  }

  if (!isE2ETestModeEnabled()) {
    // A problem is not shown: it could give away whether there is an account.
    await requestPasswordReset(request, pending);
  }

  const response = seeOther(request, `${RESET_CHECK_EMAIL_PATH}?notice=sent`);

  setPendingResetCookie(response, { ...pending, sentAt: Date.now() });

  return response;
}
