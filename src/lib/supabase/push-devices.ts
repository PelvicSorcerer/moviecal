import type { ServerSupabaseClient } from './server';

/** The account was deleted while its request was on the way. */
const NO_SUCH_ACCOUNT = '23503';

/** Names only the database's error code: its message can hold the device token. */
function failed(action: string, code: string): Error {
  return new Error(`Could not ${action} a phone for notifications (${code}).`);
}

/**
 * Makes a phone get this account's notifications, and no other account's. Repeating
 * it confirms that it still should. `false` means the account is gone.
 */
export async function registerPushDevice(
  adminClient: ServerSupabaseClient,
  userId: string,
  token: string,
): Promise<boolean> {
  const { error } = await adminClient.rpc('register_push_device', {
    device_token: token,
    target_user_id: userId,
  });

  if (error && error.code !== NO_SUCH_ACCOUNT) {
    throw failed('register', error.code);
  }

  return !error;
}

/** Forgets a phone if it is this account's. Never says whether it was. */
export async function forgetPushDevice(
  adminClient: ServerSupabaseClient,
  userId: string,
  token: string,
): Promise<void> {
  // Not a filter on the table: that would put the token in the request's address,
  // and addresses are logged.
  const { error } = await adminClient.rpc('forget_push_device', {
    device_token: token,
    target_user_id: userId,
  });

  if (error) {
    throw failed('forget', error.code);
  }
}

export const lookUpFailed = ({ code }: { code: string }): Error => failed('look up', code);

/** A phone of someone in a friends circle or on a shared list, for sending only. */
export interface MemberPhone {
  /** Exactly as the database gave it: `forgetGonePhone` compares it. */
  confirmedAt: string;
  memberId: string;
  token: string;
  userId: string;
}

/** The phones of these members of a circle. Someone who has left has none. */
export async function listPhonesOfMembers(
  adminClient: ServerSupabaseClient,
  memberIds: string[],
): Promise<MemberPhone[]> {
  const members = await adminClient.from('friend_circle_members')
    .select('id, user_id').in('id', memberIds);

  if (members.error) {
    throw lookUpFailed(members.error);
  }

  return listPhonesOfAccounts(adminClient, members.data);
}

/** The phones of members of one circle or list, so each account is given once. */
export async function listPhonesOfAccounts(
  adminClient: ServerSupabaseClient,
  members: Array<{ id: string; user_id: string }>,
): Promise<MemberPhone[]> {
  if (members.length === 0) {
    return [];
  }

  const phones = await adminClient.from('push_devices').select('token, user_id, confirmed_at')
    .in('user_id', members.map((member) => member.user_id));

  if (phones.error) {
    throw lookUpFailed(phones.error);
  }

  const memberOf = new Map(members.map((member) => [member.user_id, member.id]));

  return phones.data.map((phone) => ({
    confirmedAt: phone.confirmed_at,
    memberId: memberOf.get(phone.user_id)!,
    token: phone.token,
    userId: phone.user_id,
  }));
}

/**
 * Forgets a phone that Apple can't reach, unless it moved to another account or
 * was confirmed again since it was read. The token stays out of the address.
 */
export async function forgetGonePhone(
  adminClient: ServerSupabaseClient,
  { confirmedAt, userId }: MemberPhone,
): Promise<void> {
  const { error } = await adminClient.from('push_devices').delete()
    .eq('user_id', userId).eq('confirmed_at', confirmedAt);

  if (error) {
    throw failed('forget', error.code);
  }
}
