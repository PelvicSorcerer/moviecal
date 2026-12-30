import type { ServerSupabaseClient } from './server';

/**
 * The home ZIP code a person saved. Always pass the person's own client: row level
 * security then keeps everyone else's out of reach.
 */

/** The account was deleted while its request was on the way. */
const NO_SUCH_ACCOUNT = '23503';

/** Names only the database's error code: its message can hold the ZIP code. */
function failed(action: string, code: string): Error {
  return new Error(`Could not ${action} a home ZIP code (${code}).`);
}

/** Null when none is saved. */
export async function readHomeZip(
  userClient: ServerSupabaseClient,
  userId: string,
): Promise<string | null> {
  const { data, error } = await userClient.from('home_zips')
    .select('zip').eq('user_id', userId).maybeSingle();

  if (error) {
    throw failed('read', error.code);
  }

  return data?.zip ?? null;
}

/** Replaces the one before. `false` means the account is gone. */
export async function saveHomeZip(
  userClient: ServerSupabaseClient,
  userId: string,
  zip: string,
): Promise<boolean> {
  const { error } = await userClient.from('home_zips').upsert({ user_id: userId, zip });

  if (error && error.code !== NO_SUCH_ACCOUNT) {
    throw failed('save', error.code);
  }

  return !error;
}

/** Safe to repeat. */
export async function removeHomeZip(
  userClient: ServerSupabaseClient,
  userId: string,
): Promise<void> {
  const { error } = await userClient.from('home_zips').delete().eq('user_id', userId);

  if (error) {
    throw failed('remove', error.code);
  }
}

/**
 * The same for whoever `userClient` is signed in as, where their id isn't at hand. Row
 * level security picks the row, so never pass the server's own client.
 */
export async function readOwnHomeZip(userClient: ServerSupabaseClient): Promise<string | null> {
  const { data, error } = await userClient.from('home_zips').select('zip').maybeSingle();

  if (error) {
    throw failed('read', error.code);
  }

  return data?.zip ?? null;
}

/** Everyone's, each once and naming nobody, to know which areas to check. Never log them. */
export async function listHomeZips(adminClient: ServerSupabaseClient): Promise<string[]> {
  const { data, error } = await adminClient.from('home_zips').select('zip');

  if (error) {
    throw failed('read', error.code);
  }

  return [...new Set(data.map(({ zip }) => zip))];
}
