import type { Session, User } from '@supabase/supabase-js';
import type { NextResponse } from 'next/server';

import {
  createServerSupabaseClient,
  createServerSupabaseServiceRoleClient,
} from '../supabase/server';
import { sanitizeNextPath, type CookieValueReader } from './cookies';

/**
 * With new sign-ups on, Supabase creates a user as soon as an unknown Apple
 * account comes back. If that person already has a moviecal account, keeping
 * the new user would leave them with two. So the browser is not signed in yet:
 * the unfinished sign-in waits in this cookie while the person is asked.
 */
export const NEW_APPLE_ACCOUNT_COOKIE = 'moviecal-apple-new';
export const NEW_APPLE_ACCOUNT_PATH = '/auth/apple/new';
const NEW_APPLE_ACCOUNT_COOKIE_PATH = '/auth';
const NEW_APPLE_ACCOUNT_MAX_AGE_SECONDS = 60 * 30;

export interface NewAppleAccount {
  refreshToken: string;
  nextPath: string;
}

export type DiscardResult = 'discarded' | 'expired' | 'in-use' | 'failed';

function cookieOptions(maxAge: number) {
  return {
    httpOnly: true,
    // A form on another site cannot send this cookie, so it cannot choose for
    // the person.
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: NEW_APPLE_ACCOUNT_COOKIE_PATH,
    maxAge,
  };
}

export function setNewAppleAccountCookie(response: NextResponse, account: NewAppleAccount): void {
  response.cookies.set(
    NEW_APPLE_ACCOUNT_COOKIE,
    JSON.stringify(account),
    cookieOptions(NEW_APPLE_ACCOUNT_MAX_AGE_SECONDS),
  );
}

export function clearNewAppleAccountCookie(response: NextResponse): void {
  response.cookies.set(NEW_APPLE_ACCOUNT_COOKIE, '', cookieOptions(0));
}

export function readNewAppleAccount(reader: CookieValueReader): NewAppleAccount | null {
  const value = reader.get(NEW_APPLE_ACCOUNT_COOKIE)?.value;

  if (!value) {
    return null;
  }

  try {
    const account = JSON.parse(value) as Partial<NewAppleAccount> | null;

    if (typeof account?.refreshToken !== 'string' || !account.refreshToken) {
      return null;
    }

    return {
      refreshToken: account.refreshToken,
      nextPath: sanitizeNextPath(typeof account.nextPath === 'string' ? account.nextPath : null),
    };
  } catch {
    return null;
  }
}

function hasOnlyApple(user: User): boolean {
  const providers: unknown = user.app_metadata?.providers;

  return Array.isArray(providers)
    && providers.length > 0
    && providers.every((provider) => provider === 'apple')
    && (user.identities ?? []).every(({ provider }) => provider === 'apple');
}

/**
 * Whether nobody has chosen to keep this account: Apple is its only way in and
 * it owns or belongs to no watchlist. Keeping an account creates its personal
 * watchlist, and so does using the app.
 */
export async function isUnclaimedAppleAccount(user: User): Promise<boolean> {
  if (!hasOnlyApple(user)) {
    return false;
  }

  const admin = createServerSupabaseServiceRoleClient();
  const answers = await Promise.all([
    admin.from('watchlists').select('id').eq('owner_user_id', user.id).limit(1),
    admin.from('watchlist_memberships').select('id').eq('user_id', user.id).limit(1),
  ]);

  for (const { error } of answers) {
    if (error) {
      throw new Error(`Could not check whether an account is in use: ${error.message}`);
    }
  }

  return answers.every(({ data }) => data?.length === 0);
}

async function resumeNewAppleAccount(
  account: NewAppleAccount,
): Promise<{ session: Session; user: User } | null> {
  const { data, error } = await createServerSupabaseClient().auth.refreshSession({
    refresh_token: account.refreshToken,
  });

  return error || !data.session || !data.user ? null : { session: data.session, user: data.user };
}

/** Keeps the new account. Returns null when the unfinished sign-in expired. */
export async function keepNewAppleAccount(account: NewAppleAccount): Promise<Session | null> {
  const resumed = await resumeNewAppleAccount(account);

  if (!resumed) {
    return null;
  }

  const { error } = await createServerSupabaseServiceRoleClient().rpc(
    'ensure_personal_watchlist_for_user',
    { target_user_id: resumed.user.id },
  );

  if (error) {
    throw new Error(`Could not create a personal watchlist: ${error.message}`);
  }

  return resumed.session;
}

/**
 * Deletes the unused account so its Apple sign-in can be connected to the
 * account the person just proved is theirs. Never deletes an account that is in
 * use, or the one being connected to.
 */
export async function discardNewAppleAccount(
  account: NewAppleAccount,
  existingUserId: string,
): Promise<DiscardResult> {
  try {
    const resumed = await resumeNewAppleAccount(account);

    if (!resumed) {
      return 'expired';
    }

    if (resumed.user.id === existingUserId || !(await isUnclaimedAppleAccount(resumed.user))) {
      return 'in-use';
    }

    const { error } = await createServerSupabaseServiceRoleClient().auth.admin.deleteUser(
      resumed.user.id,
    );

    if (error) {
      throw error;
    }

    return 'discarded';
  } catch (error) {
    console.error('Could not remove an unused account.', error);

    return 'failed';
  }
}
