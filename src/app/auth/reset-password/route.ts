import type { NextRequest } from 'next/server';

import { sanitizeNextPath } from '../../../lib/auth/cookies';
import {
  isPasswordResetOn,
  requestPasswordReset,
  REQUEST_PATH,
  RESET_CHECK_EMAIL_PATH,
  setPendingResetCookie,
} from '../../../lib/auth/password-reset';
import { seeOther } from '../../../lib/auth/redirects';
import { isE2ETestModeEnabled } from '../../../lib/e2e/fixtures';

/** Asks for a link to choose a new password. */
export async function POST(request: NextRequest) {
  const formData = await request.formData();
  const emailField = formData.get('email');
  const nextPath = sanitizeNextPath(formData.get('next')?.toString());
  const email = typeof emailField === 'string' ? emailField.trim() : '';
  const next = encodeURIComponent(nextPath);

  if (!isPasswordResetOn()) {
    return seeOther(request, `/sign-in?next=${next}`);
  }

  const error = email
    ? isE2ETestModeEnabled() ? null : await requestPasswordReset(request, { email, nextPath })
    : 'invalid-email';

  if (error) {
    return seeOther(request, `${REQUEST_PATH}?error=${error}&next=${next}`);
  }

  const response = seeOther(request, RESET_CHECK_EMAIL_PATH);

  setPendingResetCookie(response, { email, nextPath, sentAt: Date.now() });

  return response;
}
