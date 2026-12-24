import type { NextRequest } from 'next/server';

import { sanitizeNextPath } from '../../../lib/auth/cookies';
import { getAuthOptions } from '../../../lib/auth/options';
import { redirectWithSignInError, seeOther } from '../../../lib/auth/redirects';
import {
  CHECK_EMAIL_PATH,
  isAcceptablePassword,
  readPendingSignUp,
  setPendingSignUpCookie,
  startSignUp,
  type SignUpError,
} from '../../../lib/auth/sign-up';
import { isE2ETestModeEnabled } from '../../../lib/e2e/fixtures';
import { SupabaseEnvironmentError } from '../../../lib/supabase/env';

function redirectWithSignUpError(request: NextRequest, error: SignUpError, nextPath: string) {
  return seeOther(request, `/sign-up?error=${error}&next=${encodeURIComponent(nextPath)}`);
}

async function signUp(
  request: NextRequest,
  fields: Parameters<typeof startSignUp>[1],
): ReturnType<typeof startSignUp> {
  if (isE2ETestModeEnabled()) {
    return { result: 'check-email', verifier: 'e2e-verifier' };
  }

  try {
    return await startSignUp(request, fields);
  } catch (error) {
    if (error instanceof SupabaseEnvironmentError) {
      return { result: 'unavailable', verifier: null };
    }

    throw error;
  }
}

/** Creates an account that waits for its email address to be confirmed. */
export async function POST(request: NextRequest) {
  const formData = await request.formData();
  const emailField = formData.get('email');
  const password = formData.get('password');
  const nextPath = sanitizeNextPath(formData.get('next')?.toString());
  const email = typeof emailField === 'string' ? emailField.trim() : '';

  // Checked here as well as on the page, which may have been open for a while.
  if (!(await getAuthOptions()).emailSignUp) {
    return redirectWithSignInError(request, 'sign-up-unavailable', nextPath);
  }

  if (!email || typeof password !== 'string' || !password) {
    return redirectWithSignUpError(request, 'missing-fields', nextPath);
  }

  if (!isAcceptablePassword(password)) {
    return redirectWithSignUpError(request, 'weak-password', nextPath);
  }

  const { result, verifier } = await signUp(request, { email, password, nextPath });

  if (result === 'closed') {
    return redirectWithSignInError(request, 'sign-up-unavailable', nextPath);
  }

  if (result !== 'check-email') {
    return redirectWithSignUpError(request, result, nextPath);
  }

  const previous = readPendingSignUp(request.cookies);
  const response = seeOther(request, CHECK_EMAIL_PATH);

  setPendingSignUpCookie(response, {
    email,
    nextPath,
    // When no new email went out, the last one this browser asked for still works.
    verifier: verifier ?? (previous?.email === email ? previous.verifier : null),
    sentAt: Date.now(),
  });

  return response;
}
