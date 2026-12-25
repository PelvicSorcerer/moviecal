import { createClient, type SupabaseClient } from '@supabase/supabase-js';

import type { Database } from '../supabase/database';
import { getPublicSupabaseEnv } from '../supabase/env';

const STORAGE_KEY = 'moviecal-pkce';
const VERIFIER_KEY = `${STORAGE_KEY}-code-verifier`;

/**
 * A Supabase client for one request of a flow that leaves the site and comes back
 * (Apple, Google, or an emailed link). Its storage lives only as long as the request;
 * `readVerifier` gets the one-time secret out, to keep in a cookie.
 */
export interface PkceAuthClient {
  client: SupabaseClient<Database>;
  readVerifier(): string | null;
}

export function createPkceAuthClient(verifier?: string): PkceAuthClient {
  const { url, anonKey } = getPublicSupabaseEnv();
  const store = new Map<string, string>();

  if (verifier) {
    store.set(VERIFIER_KEY, verifier);
  }

  const client = createClient<Database>(url, anonKey, {
    auth: {
      autoRefreshToken: false,
      detectSessionInUrl: false,
      flowType: 'pkce',
      // The client ignores custom storage unless this is on.
      persistSession: true,
      storageKey: STORAGE_KEY,
      storage: {
        getItem: (key) => store.get(key) ?? null,
        setItem: (key, value) => {
          store.set(key, value);
        },
        removeItem: (key) => {
          store.delete(key);
        },
      },
    },
  });

  return { client, readVerifier: () => store.get(VERIFIER_KEY) ?? null };
}
