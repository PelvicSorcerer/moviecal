import type { NextRequest } from 'next/server';

import { seeOther } from '../../../../lib/auth/redirects';
import {
  CHECK_EMAIL_PATH,
  mustWaitToResend,
  readPendingSignUp,
  resendConfirmation,
  setPendingSignUpCookie,
} from '../../../../lib/auth/sign-up';
import { isE2ETestModeEnabled } from '../../../../lib/e2e/fixtures';

/** Sends the confirmation email again, to the address this browser signed up with. */
export async function POST(request: NextRequest) {
  const pending = readPendingSignUp(request.cookies);

  if (!pending) {
    return seeOther(request, '/sign-up');
  }

  if (mustWaitToResend(pending)) {
    return seeOther(request, `${CHECK_EMAIL_PATH}?notice=wait`);
  }

  const verifier = isE2ETestModeEnabled() ? pending.verifier : await resendConfirmation(request, pending);
  const response = seeOther(request, `${CHECK_EMAIL_PATH}?notice=sent`);

  setPendingSignUpCookie(response, {
    ...pending,
    verifier: verifier ?? pending.verifier,
    sentAt: Date.now(),
  });

  return response;
}
