import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { NextResponse } from 'next/server';

import { isE2ETestModeEnabled } from '../e2e/fixtures';
import type { Database } from '../supabase/database';
import { getPublicSupabaseEnv, SupabaseEnvironmentError } from '../supabase/env';
import { sanitizeNextPath, type CookieValueReader } from './cookies';

/**
 * Remembers, in the browser that started an Apple sign-in, the one-time secret
 * needed to finish it. A callback opened in any other browser has no such
 * cookie, so it cannot sign anyone in.
 */
export const APPLE_FLOW_COOKIE = 'moviecal-apple-flow';
export const APPLE_CALLBACK_PATH = '/auth/apple/callback';
const APPLE_FLOW_COOKIE_PATH = '/auth/apple';
const APPLE_FLOW_MAX_AGE_SECONDS = 60 * 10;
const SETTINGS_TIMEOUT_MS = 3000;
const STORAGE_KEY = 'moviecal-apple';
const VERIFIER_KEY = `${STORAGE_KEY}-code-verifier`;

export interface AppleFlow {
  /** The stored code verifier, exactly as the Supabase client wrote it. */
  verifier: string;
  nextPath: string;
  /** True when connecting Apple to an account the person just signed in to. */
  connecting: boolean;
}

/**
 * Whether to offer Apple sign-in. New sign-ups must be off as well as Apple
 * being on: otherwise an Apple account whose email doesn't match (for example
 * with Hide My Email) would silently get a second, empty moviecal account.
 */
export async function isAppleSignInAvailable(): Promise<boolean> {
  if (isE2ETestModeEnabled()) {
    return true;
  }

  try {
    const { url, anonKey } = getPublicSupabaseEnv();
    const response = await fetch(new URL('/auth/v1/settings', url), {
      headers: { apikey: anonKey },
      cache: 'no-store',
      signal: AbortSignal.timeout(SETTINGS_TIMEOUT_MS),
    });

    if (!response.ok) {
      return false;
    }

    const settings = (await response.json()) as {
      disable_signup?: unknown;
      external?: { apple?: unknown };
    } | null;

    return settings?.external?.apple === true && settings.disable_signup === true;
  } catch (error) {
    if (!(error instanceof SupabaseEnvironmentError)) {
      console.error('Could not check whether Apple sign-in is available.', error);
    }

    return false;
  }
}

/**
 * A Supabase client for one request of the Apple flow. Its storage lives only
 * as long as the request; `readVerifier` gets the secret out for the cookie.
 */
export function createAppleAuthClient(verifier?: string): {
  client: SupabaseClient<Database>;
  readVerifier(): string | null;
} {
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

function flowCookieOptions(maxAge: number) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: APPLE_FLOW_COOKIE_PATH,
    maxAge,
  };
}

export function setAppleFlowCookie(response: NextResponse, flow: AppleFlow): void {
  response.cookies.set(
    APPLE_FLOW_COOKIE,
    JSON.stringify(flow),
    flowCookieOptions(APPLE_FLOW_MAX_AGE_SECONDS),
  );
}

export function clearAppleFlowCookie(response: NextResponse): void {
  response.cookies.set(APPLE_FLOW_COOKIE, '', flowCookieOptions(0));
}

export function readAppleFlow(reader: CookieValueReader): AppleFlow | null {
  const value = reader.get(APPLE_FLOW_COOKIE)?.value;

  if (!value) {
    return null;
  }

  try {
    const flow = JSON.parse(value) as Partial<AppleFlow> | null;

    if (typeof flow?.verifier !== 'string' || !flow.verifier) {
      return null;
    }

    return {
      verifier: flow.verifier,
      nextPath: sanitizeNextPath(typeof flow.nextPath === 'string' ? flow.nextPath : null),
      connecting: flow.connecting === true,
    };
  } catch {
    return null;
  }
}
