import { randomBytes } from 'node:crypto';

import type { Session } from '@supabase/supabase-js';
import type { NextResponse } from 'next/server';

import { createServerSupabaseClient } from '../supabase/server';
import { sanitizeNextPath, type CookieValueReader } from './cookies';

/**
 * Someone new gives only an email address. The emailed link opens a page where
 * they choose a password, so whoever can read the mailbox is always the one who
 * sets it, whoever typed the address into the sign-up form.
 */
export const CHECK_EMAIL_PATH = '/auth/sign-up/check-email';
export const CONFIRM_PATH = '/auth/sign-up/confirm';
/** Which address this browser asked for, for the check-your-email page. */
export const SIGN_UP_COOKIE = 'moviecal-sign-up';
/** A confirmed address that still needs a password. Its link is used up. */
export const CONFIRMED_COOKIE = 'moviecal-sign-up-confirmed';
const COOKIE_PATH = '/auth/sign-up';
const MAX_AGE_SECONDS = 60 * 60 * 24;
const pendingCookie = { name: SIGN_UP_COOKIE, path: COOKIE_PATH };
const confirmedCookie = { name: CONFIRMED_COOKIE, path: COOKIE_PATH };
/** Supabase sends one address at most one email a minute. */
const RESEND_WAIT_MS = 60 * 1000;

export const MIN_PASSWORD_LENGTH = 8;
/** Supabase refuses anything longer. */
export const MAX_PASSWORD_BYTES = 72;

export type SignUpError = 'invalid-email' | 'too-many-tries' | 'unavailable';
export type PasswordError = 'leaked-password' | 'unavailable' | 'weak-password';

export interface PendingSignUp {
  email: string;
  nextPath: string;
  /** When this browser last asked for an email, in milliseconds. */
  sentAt: number;
}

export interface ConfirmedSignUp {
  refreshToken: string;
  nextPath: string;
}

export function setFlowCookie(
  response: NextResponse,
  { name, path }: { name: string; path: string },
  value: string,
  maxAge = MAX_AGE_SECONDS,
): void {
  response.cookies.set(name, value, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path,
    maxAge,
  });
}

export function setPendingSignUpCookie(response: NextResponse, pending: PendingSignUp): void {
  setFlowCookie(response, pendingCookie, JSON.stringify(pending));
}

export function setConfirmedSignUpCookie(response: NextResponse, confirmed: ConfirmedSignUp): void {
  setFlowCookie(response, confirmedCookie, JSON.stringify(confirmed));
}

export function clearSignUpCookies(response: NextResponse): void {
  setFlowCookie(response, pendingCookie, '', 0);
  setFlowCookie(response, confirmedCookie, '', 0);
}

function readCookie(reader: CookieValueReader, name: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(reader.get(name)?.value ?? '');

    return typeof value === 'object' ? value as Record<string, unknown> | null : null;
  } catch {
    return null;
  }
}

const readNextPath = (value: unknown) => sanitizeNextPath(typeof value === 'string' ? value : null);

export function readPendingSignUp(
  reader: CookieValueReader,
  name = SIGN_UP_COOKIE,
): PendingSignUp | null {
  const value = readCookie(reader, name);

  if (typeof value?.email !== 'string' || !value.email) {
    return null;
  }

  return {
    email: value.email,
    nextPath: readNextPath(value.nextPath),
    sentAt: typeof value.sentAt === 'number' ? value.sentAt : 0,
  };
}

export function readConfirmedSignUp(
  reader: CookieValueReader,
  name = CONFIRMED_COOKIE,
): ConfirmedSignUp | null {
  const value = readCookie(reader, name);

  if (typeof value?.refreshToken !== 'string' || !value.refreshToken) {
    return null;
  }

  return { refreshToken: value.refreshToken, nextPath: readNextPath(value.nextPath) };
}

export function mustWaitToResend(pending: PendingSignUp): boolean {
  return Date.now() - pending.sentAt < RESEND_WAIT_MS;
}

/**
 * The email template adds the one-time token to this address. It relies on the
 * query string being there already.
 */
function confirmUrl(request: Request, nextPath: string): string {
  const url = new URL(CONFIRM_PATH, request.url);

  url.searchParams.set('next', nextPath);

  return url.toString();
}

export function isAcceptablePassword(password: string): boolean {
  return password.length >= MIN_PASSWORD_LENGTH
    && Buffer.byteLength(password) <= MAX_PASSWORD_BYTES;
}

/** Nobody ever learns it. The ending satisfies any rule about which characters to use. */
const unknownPassword = () => `${randomBytes(32).toString('base64url')}aA1!`;

/**
 * Asks Supabase for a new account and its confirmation email. An address that
 * already has an account gets neither, and the result does not say so: only
 * problems that have nothing to do with the address's account are reported.
 */
export async function startSignUp(
  request: Request,
  { email, nextPath }: { email: string; nextPath: string },
): Promise<SignUpError | 'closed' | null> {
  const { error } = await createServerSupabaseClient().auth.signUp({
    email,
    // Supabase needs one. The person's own replaces it.
    password: unknownPassword(),
    options: { emailRedirectTo: confirmUrl(request, nextPath) },
  });

  switch (error?.code) {
    case 'signup_disabled':
    case 'email_provider_disabled':
      return 'closed';
    case 'email_address_invalid':
    case 'validation_failed':
      return 'invalid-email';
    case 'over_request_rate_limit':
      return 'too-many-tries';
  }

  if (error) {
    console.error('A sign-up did not go through.', { errorCode: error.code, status: error.status });
  }

  // Supabase could not be reached, whoever the address belongs to. What is left,
  // such as the email limit, only happens to an address without a confirmed
  // account, so reporting it would give that away.
  return error?.name === 'AuthRetryableFetchError' ? 'unavailable' : null;
}

/** Sends the confirmation email again. */
export async function resendConfirmation(
  request: Request,
  { email, nextPath }: PendingSignUp,
): Promise<void> {
  const { error } = await createServerSupabaseClient().auth.resend({
    type: 'signup',
    email,
    options: { emailRedirectTo: confirmUrl(request, nextPath) },
  });

  if (error) {
    // Not shown: like above, it could give away whether there is an account.
    console.error('A confirmation email was not sent again.', { errorCode: error.code, status: error.status });
  }
}

export type FinishResult =
  | { status: 'signed-in'; session: Session }
  | { status: 'expired' }
  /** With a refresh token, the link is used up and only the password is missing. */
  | { status: 'failed'; error: PasswordError; refreshToken?: string };

/**
 * Uses the emailed one-time token, or picks up where an earlier try stopped, and
 * sets the password. Setting it also signs out anyone else, so nothing from
 * before the address was confirmed survives.
 */
export async function choosePasswordFromLink(
  type: 'signup' | 'recovery',
  proof: { tokenHash: string } | { refreshToken: string },
  password: string,
): Promise<FinishResult> {
  const { auth } = createServerSupabaseClient();
  const { data, error } = 'tokenHash' in proof
    ? await auth.verifyOtp({ type, token_hash: proof.tokenHash })
    : await auth.refreshSession({ refresh_token: proof.refreshToken });

  if (error?.name === 'AuthRetryableFetchError') {
    return { status: 'failed', error: 'unavailable' };
  }

  if (error || !data.session) {
    return { status: 'expired' };
  }

  const { error: passwordError } = await auth.updateUser({ password });

  // The same password means an earlier try got through but its answer was lost.
  if (!passwordError || passwordError.code === 'same_password') {
    return { status: 'signed-in', session: data.session };
  }

  // Supabase keeps the first password given for an address, which could be a
  // stranger's. The address is confirmed now, so that one must stop working even
  // if the person never comes back to choose another.
  const { error: replaceError } = await auth.updateUser({ password: unknownPassword() });

  if (replaceError) {
    console.error('An earlier password may still work.', { errorCode: replaceError.code });
  }

  const refreshToken = data.session.refresh_token;

  if (passwordError.code === 'weak_password') {
    const reasons: unknown = 'reasons' in passwordError ? passwordError.reasons : undefined;
    const leaked = Array.isArray(reasons) && reasons.includes('pwned');

    return { status: 'failed', error: leaked ? 'leaked-password' : 'weak-password', refreshToken };
  }

  console.error('A password from an emailed link was not saved.', { errorCode: passwordError.code });

  return { status: 'failed', error: 'unavailable', refreshToken };
}
