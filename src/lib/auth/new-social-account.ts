import type { Session, User } from '@supabase/supabase-js';
import type { NextResponse } from 'next/server';

import {
  createServerSupabaseClient,
  createServerSupabaseServiceRoleClient,
} from '../supabase/server';
import { sanitizeNextPath, type CookieValueReader } from './cookies';
import { isSocialProvider, type SocialProvider } from './providers';

/**
 * With new sign-ups on, Supabase creates a user as soon as an unknown Apple or
 * Google account comes back. If that person already has a moviecal account, keeping
 * the new user would leave them with two. So the browser is not signed in yet:
 * the unfinished sign-in waits in this cookie while the person is asked.
 */
export const newAccountCookieName = (provider: SocialProvider) => `moviecal-${provider}-new`;
export const newAccountPath = (provider: SocialProvider) => `/auth/${provider}/new`;
const NEW_ACCOUNT_COOKIE_PATH = '/auth';
const NEW_ACCOUNT_MAX_AGE_SECONDS = 60 * 30;

export interface NewAccount {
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
    path: NEW_ACCOUNT_COOKIE_PATH,
    maxAge,
  };
}

export function setNewAccountCookie(
  response: NextResponse,
  provider: SocialProvider,
  account: NewAccount,
): void {
  response.cookies.set(
    newAccountCookieName(provider),
    JSON.stringify(account),
    cookieOptions(NEW_ACCOUNT_MAX_AGE_SECONDS),
  );
}

export function clearNewAccountCookie(response: NextResponse, provider: SocialProvider): void {
  response.cookies.set(newAccountCookieName(provider), '', cookieOptions(0));
}

export function readNewAccount(
  reader: CookieValueReader,
  provider: SocialProvider,
): NewAccount | null {
  const value = reader.get(newAccountCookieName(provider))?.value;

  if (!value) {
    return null;
  }

  try {
    const account = JSON.parse(value) as Partial<NewAccount> | null;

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

function hasOnlySocialProviders(user: User): boolean {
  const providers: unknown = user.app_metadata?.providers;

  return Array.isArray(providers)
    && providers.length > 0
    && providers.every(isSocialProvider)
    && (user.identities ?? []).every(({ provider }) => isSocialProvider(provider));
}

/**
 * Whether nobody has chosen to keep this account: Apple and Google are its only
 * ways in and it owns or belongs to no watchlist. It can have both, because
 * Supabase puts two that share an email address on one account. Keeping an account creates its personal
 * watchlist, and so does using the app.
 */
export async function isUnclaimedAccount(user: User): Promise<boolean> {
  if (!hasOnlySocialProviders(user)) {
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

async function resumeNewAccount(
  account: NewAccount,
): Promise<{ session: Session; user: User } | null> {
  const { data, error } = await createServerSupabaseClient().auth.refreshSession({
    refresh_token: account.refreshToken,
  });

  return error || !data.session || !data.user ? null : { session: data.session, user: data.user };
}

/** Keeps the new account. Returns null when the unfinished sign-in expired. */
export async function keepNewAccount(account: NewAccount): Promise<Session | null> {
  const resumed = await resumeNewAccount(account);

  if (!resumed) {
    return null;
  }

  await keepUser(resumed.user.id);

  return resumed.session;
}

/** Marks an account as kept, by creating its personal watchlist. */
export async function keepUser(userId: string): Promise<void> {
  const { error } = await createServerSupabaseServiceRoleClient().rpc(
    'ensure_personal_watchlist_for_user',
    { target_user_id: userId },
  );

  if (error) {
    throw new Error(`Could not create a personal watchlist: ${error.message}`);
  }
}

/**
 * Deletes a user nobody chose to keep, so its Apple or Google sign-in can be
 * connected to `existingUserId`. The caller must have proof of both accounts.
 */
export async function discardUnclaimedUser(
  user: User,
  existingUserId: string,
): Promise<'discarded' | 'in-use'> {
  if (user.id === existingUserId || !(await isUnclaimedAccount(user))) {
    return 'in-use';
  }

  const { error } = await createServerSupabaseServiceRoleClient().auth.admin.deleteUser(user.id);

  if (error) {
    throw error;
  }

  return 'discarded';
}

/**
 * Deletes the unused account so its sign-in can be connected to the
 * account the person just proved is theirs. Never deletes an account that is in
 * use, or the one being connected to.
 */
export async function discardNewAccount(
  account: NewAccount,
  existingUserId: string,
): Promise<DiscardResult> {
  try {
    const resumed = await resumeNewAccount(account);

    if (!resumed) {
      return 'expired';
    }

    return await discardUnclaimedUser(resumed.user, existingUserId);
  } catch (error) {
    console.error('Could not remove an unused account.', error);

    return 'failed';
  }
}
