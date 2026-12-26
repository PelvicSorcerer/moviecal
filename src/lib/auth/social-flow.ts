import type { NextResponse } from 'next/server';

import { sanitizeNextPath, type CookieValueReader } from './cookies';
import { getAuthOptions } from './options';
import { createPkceAuthClient } from './pkce';
import { isSocialProvider, type SocialProvider } from './providers';

/**
 * Remembers, in the browser that started an Apple or Google sign-in, the secret
 * needed to finish it. A callback opened in any other browser has no such
 * cookie, so it cannot sign anyone in.
 */
export const flowCookieName = (provider: SocialProvider) => `moviecal-${provider}-flow`;
export const callbackPath = (provider: SocialProvider) => `/auth/${provider}/callback`;
const FLOW_MAX_AGE_SECONDS = 60 * 10;

export interface SocialFlow {
  /** The stored code verifier, exactly as the Supabase client wrote it. */
  verifier: string;
  nextPath: string;
  /** True when connecting to an account the person just signed in to. */
  connecting: boolean;
  /** Signing in proves which account to connect this other provider to. */
  thenConnect: SocialProvider | null;
  /**
   * Set only when the person went to Apple to confirm deleting this account. The
   * return then deletes it, if it is the same account, and signs nobody in.
   */
  deletingUserId?: string;
  /** Set only when Google returns straight to this site (lib/auth/google.ts). */
  direct?: {
    state: string;
    /** The unhashed value; Google was given its hash. */
    nonce: string;
    /** Signs in to the account being connected to, while `connecting`. */
    refreshToken: string | null;
  };
}

/** Whether to offer a provider. It works with new sign-ups on or off. */
export async function isProviderAvailable(provider: SocialProvider): Promise<boolean> {
  return (await getAuthOptions()).providers.includes(provider);
}

/** Where to send the browser to sign in through Supabase, and the secret to keep. */
export async function startProviderSignIn(
  request: Request,
  provider: SocialProvider,
): Promise<{ url: string; verifier: string } | null> {
  const { client, readVerifier } = createPkceAuthClient();
  const { data, error } = await client.auth.signInWithOAuth({
    provider,
    options: {
      redirectTo: new URL(callbackPath(provider), request.url).toString(),
      skipBrowserRedirect: true,
      // Otherwise Google may pick an account without asking.
      queryParams: provider === 'google' ? { prompt: 'select_account' } : undefined,
    },
  });
  const verifier = readVerifier();

  return error || !data.url || !verifier ? null : { url: data.url, verifier };
}

function flowCookieOptions(provider: SocialProvider, maxAge: number) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: `/auth/${provider}`,
    maxAge,
  };
}

export function setFlowCookie(
  response: NextResponse,
  provider: SocialProvider,
  flow: SocialFlow,
): void {
  response.cookies.set(
    flowCookieName(provider),
    JSON.stringify(flow),
    flowCookieOptions(provider, FLOW_MAX_AGE_SECONDS),
  );
}

export function clearFlowCookie(response: NextResponse, provider: SocialProvider): void {
  response.cookies.set(flowCookieName(provider), '', flowCookieOptions(provider, 0));
}

function readDirect(value: Partial<NonNullable<SocialFlow['direct']>>) {
  const { state, nonce, refreshToken } = value;

  if (typeof state !== 'string' || !state || typeof nonce !== 'string' || !nonce) {
    // Caught by readFlow, which then treats the whole cookie as absent.
    throw new Error('Incomplete sign-in cookie.');
  }

  return { state, nonce, refreshToken: typeof refreshToken === 'string' && refreshToken ? refreshToken : null };
}

export function readFlow(
  reader: CookieValueReader,
  provider: SocialProvider,
): SocialFlow | null {
  const value = reader.get(flowCookieName(provider))?.value;

  if (!value) {
    return null;
  }

  try {
    const flow = JSON.parse(value) as Partial<SocialFlow> | null;

    if (typeof flow?.verifier !== 'string' || !flow.verifier) {
      return null;
    }

    return {
      verifier: flow.verifier,
      nextPath: sanitizeNextPath(typeof flow.nextPath === 'string' ? flow.nextPath : null),
      connecting: flow.connecting === true,
      thenConnect: isSocialProvider(flow.thenConnect) ? flow.thenConnect : null,
      ...(typeof flow.deletingUserId === 'string' && flow.deletingUserId
        ? { deletingUserId: flow.deletingUserId }
        : {}),
      ...(flow.direct ? { direct: readDirect(flow.direct) } : {}),
    };
  } catch {
    return null;
  }
}
