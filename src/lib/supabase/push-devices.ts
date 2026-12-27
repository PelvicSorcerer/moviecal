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
