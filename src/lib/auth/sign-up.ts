import type { NextResponse } from 'next/server';

import { createServerSupabaseServiceRoleClient } from '../supabase/server';
import { sanitizeNextPath, type CookieValueReader } from './cookies';
import { createPkceAuthClient } from './pkce';

/**
 * Remembers, in the browser that asked for a new account, which address is
 * waiting to be confirmed and the one-time secret that lets the emailed link
 * sign in. In any other browser the link only confirms the address.
 */
export const SIGN_UP_COOKIE = 'moviecal-sign-up';
export const CHECK_EMAIL_PATH = '/auth/sign-up/check-email';
const CONFIRM_PATH = '/auth/sign-up/confirm';
const SIGN_UP_COOKIE_PATH = '/auth/sign-up';
const SIGN_UP_MAX_AGE_SECONDS = 60 * 60 * 24;
/** Supabase sends one address at most one email a minute. */
const RESEND_WAIT_MS = 60 * 1000;

export const MIN_PASSWORD_LENGTH = 8;
/** Supabase refuses anything longer. */
export const MAX_PASSWORD_BYTES = 72;

export type SignUpError =
  | 'invalid-email'
  | 'leaked-password'
  | 'missing-fields'
  | 'too-many-tries'
  | 'unavailable'
  | 'weak-password';

export type SignUpResult = SignUpError | 'closed' | 'check-email';

export interface PendingSignUp {
  email: string;
  nextPath: string;
  /** Null when no emailed link can sign in from this browser. */
  verifier: string | null;
  /** When this browser last asked for an email, in milliseconds. */
  sentAt: number;
}

function cookieOptions(maxAge: number) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: SIGN_UP_COOKIE_PATH,
    maxAge,
  };
}

export function setPendingSignUpCookie(response: NextResponse, pending: PendingSignUp): void {
  response.cookies.set(SIGN_UP_COOKIE, JSON.stringify(pending), cookieOptions(SIGN_UP_MAX_AGE_SECONDS));
}

export function clearPendingSignUpCookie(response: NextResponse): void {
  response.cookies.set(SIGN_UP_COOKIE, '', cookieOptions(0));
}

export function readPendingSignUp(reader: CookieValueReader): PendingSignUp | null {
  const value = reader.get(SIGN_UP_COOKIE)?.value;

  if (!value) {
    return null;
  }

  try {
    const pending = JSON.parse(value) as Partial<PendingSignUp> | null;

    if (typeof pending?.email !== 'string' || !pending.email) {
      return null;
    }

    return {
      email: pending.email,
      nextPath: sanitizeNextPath(typeof pending.nextPath === 'string' ? pending.nextPath : null),
      verifier: typeof pending.verifier === 'string' && pending.verifier ? pending.verifier : null,
      sentAt: typeof pending.sentAt === 'number' ? pending.sentAt : 0,
    };
  } catch {
    return null;
  }
}

export function mustWaitToResend(pending: PendingSignUp): boolean {
  return Date.now() - pending.sentAt < RESEND_WAIT_MS;
}

/** The page to return to travels in the link too, for when it opens elsewhere. */
function confirmUrl(request: Request, nextPath: string): string {
  const url = new URL(CONFIRM_PATH, request.url);

  url.searchParams.set('next', nextPath);

  return url.toString();
}

export function isAcceptablePassword(password: string): boolean {
  return password.length >= MIN_PASSWORD_LENGTH
    && Buffer.byteLength(password) <= MAX_PASSWORD_BYTES;
}

/**
 * Asks Supabase for a new account and its confirmation email. An address that
 * already has an account gets neither, and the result does not say so: only
 * problems that have nothing to do with the address's account are reported.
 */
export async function startSignUp(
  request: Request,
  { email, password, nextPath }: { email: string; password: string; nextPath: string },
): Promise<{ result: SignUpResult; verifier: string | null }> {
  // Made first, so that a missing key stops this before anything is created.
  const admin = createServerSupabaseServiceRoleClient();
  const { client, readVerifier } = createPkceAuthClient();
  const { data, error } = await client.auth.signUp({
    email,
    password,
    options: { emailRedirectTo: confirmUrl(request, nextPath) },
  });

  if (error) {
    const reasons: unknown = 'reasons' in error ? error.reasons : undefined;

    switch (error.code) {
      case 'signup_disabled':
      case 'email_provider_disabled':
        return { result: 'closed', verifier: null };
      case 'weak_password':
        return {
          result: Array.isArray(reasons) && reasons.includes('pwned') ? 'leaked-password' : 'weak-password',
          verifier: null,
        };
      case 'email_address_invalid':
      case 'validation_failed':
        return { result: 'invalid-email', verifier: null };
      case 'over_request_rate_limit':
        return { result: 'too-many-tries', verifier: null };
    }

    console.error('A sign-up did not go through.', { errorCode: error.code, status: error.status });

    // Supabase could not be reached, whoever the address belongs to.
    if (error.name === 'AuthRetryableFetchError') {
      return { result: 'unavailable', verifier: null };
    }

    // What is left, such as the email limit, only happens to an address without
    // a confirmed account, so reporting it would give that away.
    return { result: 'check-email', verifier: null };
  }

  const user = data.user;

  // Supabase keeps the first password when an unconfirmed address signs up
  // again. That could be one chosen by a stranger who used the address first,
  // so the newest one must replace it. An address that has an account comes
  // back as a made-up user with no identities, and is never touched.
  if (user?.identities?.length && !user.email_confirmed_at && !data.session) {
    const { error: passwordError } = await admin.auth.admin.updateUserById(user.id, {
      password,
    });

    if (passwordError) {
      console.error('Could not store the password of a new account.', { errorCode: passwordError.code });

      return { result: 'unavailable', verifier: null };
    }
  }

  return { result: 'check-email', verifier: readVerifier() };
}

/** Sends the confirmation email again. Returns the new secret, if there is one. */
export async function resendConfirmation(
  request: Request,
  { email, nextPath }: PendingSignUp,
): Promise<string | null> {
  const { client, readVerifier } = createPkceAuthClient();
  const { error } = await client.auth.resend({
    type: 'signup',
    email,
    options: { emailRedirectTo: confirmUrl(request, nextPath) },
  });

  if (error) {
    // Not shown: like above, it could give away whether there is an account.
    console.error('A confirmation email was not sent again.', { errorCode: error.code, status: error.status });

    return null;
  }

  return readVerifier();
}
