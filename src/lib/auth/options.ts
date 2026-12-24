import { isE2ETestModeEnabled } from '../e2e/fixtures';
import { getPublicSupabaseEnv, SupabaseEnvironmentError } from '../supabase/env';

const SETTINGS_TIMEOUT_MS = 3000;

export interface AuthOptions {
  /** Continue with Apple can be offered. */
  apple: boolean;
  /** Someone new can join, by at least one of the ways below. */
  signUp: boolean;
  /** Someone new can join with an email address and password. */
  emailSignUp: boolean;
}

const NONE: AuthOptions = { apple: false, signUp: false, emailSignUp: false };

interface AuthSettings {
  disable_signup?: unknown;
  mailer_autoconfirm?: unknown;
  external?: { apple?: unknown; email?: unknown };
}

/**
 * What the Supabase project's public settings allow. Anything missing or
 * unexpected counts as off.
 */
export async function getAuthOptions(): Promise<AuthOptions> {
  if (isE2ETestModeEnabled()) {
    return { apple: true, signUp: true, emailSignUp: true };
  }

  try {
    const { url, anonKey } = getPublicSupabaseEnv();
    const response = await fetch(new URL('/auth/v1/settings', url), {
      headers: { apikey: anonKey },
      cache: 'no-store',
      signal: AbortSignal.timeout(SETTINGS_TIMEOUT_MS),
    });

    if (!response.ok) {
      return NONE;
    }

    const settings = (await response.json()) as AuthSettings | null;
    const apple = settings?.external?.apple === true;
    const open = settings?.disable_signup === false;
    // Without confirmation, anyone could take someone else's address.
    const emailSignUp = open
      && settings?.external?.email === true
      && settings.mailer_autoconfirm === false;

    return { apple, signUp: emailSignUp || (open && apple), emailSignUp };
  } catch (error) {
    if (!(error instanceof SupabaseEnvironmentError)) {
      console.error('Could not check which ways to sign in are available.', error);
    }

    return NONE;
  }
}
