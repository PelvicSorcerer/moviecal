import type { NextResponse } from 'next/server';

import { isE2ETestModeEnabled } from '../e2e/fixtures';
import { createServerSupabaseClient } from '../supabase/server';
import type { CookieValueReader } from './cookies';
import {
  readConfirmedSignUp,
  readPendingSignUp,
  setFlowCookie,
  type ConfirmedSignUp,
  type PendingSignUp,
} from './sign-up';

/**
 * A forgotten password is replaced the way a new one is chosen: the emailed link
 * opens a page on this site, and nothing is used up until the password is sent.
 *
 * Supabase's own reset link must not be used. It confirms an unconfirmed address
 * as soon as it is opened and leaves the password alone, so a stranger who had
 * signed up with someone else's address would keep a working password.
 */
export const REQUEST_PATH = '/forgot-password';
export const RESET_CHECK_EMAIL_PATH = '/auth/reset-password/check-email';
export const RESET_CONFIRM_PATH = '/auth/reset-password/confirm';
export const RESET_COOKIE = 'moviecal-reset';
/** A used link whose new password was refused. */
export const RESET_CONFIRMED_COOKIE = 'moviecal-reset-confirmed';
const COOKIE_PATH = '/auth/reset-password';
const pendingCookie = { name: RESET_COOKIE, path: COOKIE_PATH };
const confirmedCookie = { name: RESET_CONFIRMED_COOKIE, path: COOKIE_PATH };

export type ResetRequestError = 'invalid-email' | 'too-many-tries' | 'unavailable';

/**
 * Off until the Supabase project's "Reset password" email links to this site,
 * which the site cannot detect. See docs/technical/deployment-plan.md.
 */
export function isPasswordResetOn(): boolean {
  return isE2ETestModeEnabled() || process.env.PASSWORD_RESET_EMAILS === 'on';
}

export function setPendingResetCookie(response: NextResponse, pending: PendingSignUp): void {
  setFlowCookie(response, pendingCookie, JSON.stringify(pending));
}

export function setConfirmedResetCookie(response: NextResponse, confirmed: ConfirmedSignUp): void {
  setFlowCookie(response, confirmedCookie, JSON.stringify(confirmed));
}

export function clearResetCookies(response: NextResponse): void {
  setFlowCookie(response, pendingCookie, '', 0);
  setFlowCookie(response, confirmedCookie, '', 0);
}

export const readPendingReset = (reader: CookieValueReader) =>
  readPendingSignUp(reader, RESET_COOKIE);

export const readConfirmedReset = (reader: CookieValueReader) =>
  readConfirmedSignUp(reader, RESET_CONFIRMED_COOKIE);

/**
 * Asks Supabase to email a reset link. An address without an account gets none,
 * and the result does not say so: only problems that have nothing to do with the
 * address's account are reported.
 */
export async function requestPasswordReset(
  request: Request,
  { email, nextPath }: { email: string; nextPath: string },
): Promise<ResetRequestError | null> {
  // The email template adds the one-time token after this query string.
  const redirectTo = new URL(RESET_CONFIRM_PATH, request.url);

  redirectTo.searchParams.set('next', nextPath);

  const { error } = await createServerSupabaseClient().auth.resetPasswordForEmail(email, {
    redirectTo: redirectTo.toString(),
  });

  switch (error?.code) {
    case 'email_address_invalid':
    case 'validation_failed':
      return 'invalid-email';
    case 'over_request_rate_limit':
      return 'too-many-tries';
  }

  if (error) {
    console.error('A password reset email was not sent.', { errorCode: error.code, status: error.status });
  }

  // Supabase could not be reached, whoever the address belongs to. What is left,
  // such as the email limit, only happens to an address with an account.
  return error?.name === 'AuthRetryableFetchError' ? 'unavailable' : null;
}
