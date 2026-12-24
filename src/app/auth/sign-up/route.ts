import type { NextRequest } from 'next/server';

import { sanitizeNextPath } from '../../../lib/auth/cookies';
import { getAuthOptions } from '../../../lib/auth/options';
import { redirectWithSignInError, seeOther } from '../../../lib/auth/redirects';
import { CHECK_EMAIL_PATH, setPendingSignUpCookie, startSignUp } from '../../../lib/auth/sign-up';
import { isE2ETestModeEnabled } from '../../../lib/e2e/fixtures';

/** Asks for an account, which waits for its email address to be confirmed. */
export async function POST(request: NextRequest) {
  const formData = await request.formData();
  const emailField = formData.get('email');
  const nextPath = sanitizeNextPath(formData.get('next')?.toString());
  const email = typeof emailField === 'string' ? emailField.trim() : '';

  // Checked here as well as on the page, which may have been open for a while.
  if (!(await getAuthOptions()).emailSignUp) {
    return redirectWithSignInError(request, 'sign-up-unavailable', nextPath);
  }

  const error = email
    ? isE2ETestModeEnabled() ? null : await startSignUp(request, { email, nextPath })
    : 'invalid-email';

  if (error === 'closed') {
    return redirectWithSignInError(request, 'sign-up-unavailable', nextPath);
  }

  if (error) {
    return seeOther(request, `/sign-up?error=${error}&next=${encodeURIComponent(nextPath)}`);
  }

  const response = seeOther(request, CHECK_EMAIL_PATH);

  setPendingSignUpCookie(response, { email, nextPath, sentAt: Date.now() });

  return response;
}
