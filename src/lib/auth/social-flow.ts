import type { NextResponse } from 'next/server';

import { sanitizeNextPath, type CookieValueReader } from './cookies';
import { getAuthOptions } from './options';
import type { SocialProvider } from './providers';

/**
 * Remembers, in the browser that started a sign-in elsewhere, the one-time secret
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
}

/** Whether to offer a provider. It works with new sign-ups on or off. */
export async function isProviderAvailable(provider: SocialProvider): Promise<boolean> {
  return (await getAuthOptions())[provider];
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
    };
  } catch {
    return null;
  }
}
