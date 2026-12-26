import type { User } from '@supabase/supabase-js';

import {
  createServerSupabaseServiceRoleClient,
  type ServerSupabaseClient,
} from '../supabase/server';
import {
  exchangeAppleProof,
  getAppleSigningKey,
  revokeAppleGrant,
  type AppleProof,
} from './apple-tokens';

export interface OwnedSharedList {
  id: string;
  name: string;
  /** People who joined. Someone invited who has not joined does not count. */
  otherMemberCount: number;
  /** Who the list passes to. Null means nobody else is on it, so it is deleted. */
  nextOwnerEmail: string | null;
}

/** What a person should see before they confirm deleting their account. */
export interface AccountDeletionPreview {
  email: string | null;
  usesApple: boolean;
  ownedSharedLists: OwnedSharedList[];
}

/**
 * `revoked`: moviecal no longer has access to the Apple account. `manual`: it may
 * still, so tell the person how to remove it. `none`: there was no Apple sign-in.
 */
export type AppleAccess = 'revoked' | 'manual' | 'none';

export type AccountDeletionResult =
  | { deleted: true; appleAccess: AppleAccess }
  | { deleted: false; reason: 'different-apple-account' };

/** The Apple accounts that can sign in to this user, by Apple's identifier. */
function appleUserIds(user: User): string[] {
  return (user.identities ?? [])
    .filter(({ provider }) => provider === 'apple')
    .map(({ id, identity_data }) => String(identity_data?.sub ?? id));
}

/**
 * Who a shared list passes to when its owner's account is deleted: the member who
 * joined first. The database makes the same choice when it hands the list over
 * (MOV-613), so change both together.
 */
async function getNextOwner(
  watchlistId: string,
  ownerUserId: string,
  userClient: ServerSupabaseClient,
): Promise<Pick<OwnedSharedList, 'otherMemberCount' | 'nextOwnerEmail'>> {
  const { data, count, error } = await userClient
    .from('watchlist_memberships')
    .select('user_id', { count: 'exact' })
    .eq('watchlist_id', watchlistId)
    .neq('user_id', ownerUserId)
    .not('accepted_at', 'is', null)
    .order('accepted_at')
    .order('id')
    .limit(1);

  if (error || count === null) {
    throw new Error(`Could not read the members of a list: ${error?.message ?? 'no count'}`);
  }

  if (data.length === 0) {
    return { otherMemberCount: 0, nextOwnerEmail: null };
  }

  const nextOwner = await createServerSupabaseServiceRoleClient()
    .auth.admin.getUserById(data[0].user_id);

  // Never null here: that would say the list is about to be deleted.
  if (!nextOwner.data.user?.email) {
    throw new Error('Could not read the email address of the next owner of a list.');
  }

  return { otherMemberCount: count, nextOwnerEmail: nextOwner.data.user.email };
}

/** `user` must come from the auth server, and `userClient` must act as that user. */
export async function getAccountDeletionPreview(
  user: User,
  userClient: ServerSupabaseClient,
): Promise<AccountDeletionPreview> {
  const { data, error } = await userClient
    .from('watchlists')
    .select('id, name')
    .eq('owner_user_id', user.id)
    .eq('kind', 'shared')
    .order('name')
    .order('id');

  if (error) {
    throw new Error(`Could not read the shared lists of an account: ${error.message}`);
  }

  return {
    email: user.email || null,
    usesApple: appleUserIds(user).length > 0,
    ownedSharedLists: await Promise.all(data.map(async ({ id, name }) => ({
      id,
      name,
      ...(await getNextOwner(id, user.id, userClient)),
    }))),
  };
}

/**
 * Permanently deletes an account. Every table cascades from the sign-in account,
 * so one call removes it all, and the database decides what becomes of shared lists. `user` must be the caller, as the auth server
 * returned them; never pass a user chosen by a request.
 *
 * Trouble with Apple never stops the deletion, except when the proof belongs to
 * an Apple account that is not this person's.
 */
export async function deleteAccount(
  user: User,
  appleProof: AppleProof | null,
): Promise<AccountDeletionResult> {
  const linkedAppleUsers = appleUserIds(user);
  const key = linkedAppleUsers.length > 0 && appleProof ? getAppleSigningKey() : null;
  // Before deleting, because the code is short-lived and shows whose Apple account it is.
  const grant = key && appleProof ? await exchangeAppleProof(key, appleProof) : null;

  if (grant && !linkedAppleUsers.includes(grant.appleUserId)) {
    return { deleted: false, reason: 'different-apple-account' };
  }

  const { error } = await createServerSupabaseServiceRoleClient().auth.admin.deleteUser(user.id);

  if (error) {
    throw error;
  }

  if (linkedAppleUsers.length === 0) {
    return { deleted: true, appleAccess: 'none' };
  }

  // After deleting, so that a failed deletion leaves Apple sign-in working.
  const revoked = key !== null && grant !== null && (await revokeAppleGrant(key, grant));

  return { deleted: true, appleAccess: revoked ? 'revoked' : 'manual' };
}
