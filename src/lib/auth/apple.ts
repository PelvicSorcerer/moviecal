import type { NextResponse } from 'next/server';

import { sanitizeNextPath, type CookieValueReader } from './cookies';
import { getAuthOptions } from './options';

/**
 * Remembers, in the browser that started an Apple sign-in, the one-time secret
 * needed to finish it. A callback opened in any other browser has no such
 * cookie, so it cannot sign anyone in.
 */
export const APPLE_FLOW_COOKIE = 'moviecal-apple-flow';
export const APPLE_CALLBACK_PATH = '/auth/apple/callback';
const APPLE_FLOW_COOKIE_PATH = '/auth/apple';
const APPLE_FLOW_MAX_AGE_SECONDS = 60 * 10;

export interface AppleFlow {
  /** The stored code verifier, exactly as the Supabase client wrote it. */
  verifier: string;
  nextPath: string;
  /** True when connecting Apple to an account the person just signed in to. */
  connecting: boolean;
}

/** Whether to offer Apple sign-in. It works with new sign-ups on or off. */
export async function isAppleSignInAvailable(): Promise<boolean> {
  return (await getAuthOptions()).apple;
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
