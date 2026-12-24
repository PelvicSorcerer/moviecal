import type { Session } from '@supabase/supabase-js';

export const ACCESS_TOKEN_COOKIE = 'moviecal-access-token';
export const REFRESH_TOKEN_COOKIE = 'moviecal-refresh-token';
const REFRESH_TOKEN_MAX_AGE_SECONDS = 60 * 60 * 24 * 30;

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
}

export interface CookieValueReader {
  get(name: string): { value: string } | undefined;
}

export function readAuthTokens(reader: CookieValueReader): AuthTokens | null {
  const accessToken = reader.get(ACCESS_TOKEN_COOKIE)?.value;
  const refreshToken = reader.get(REFRESH_TOKEN_COOKIE)?.value;

  if (!accessToken || !refreshToken) {
    return null;
  }

  return { accessToken, refreshToken };
}

export function createAccessTokenCookieOptions(expiresIn: number | undefined) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: expiresIn ?? 60 * 60,
  };
}

export function createRefreshTokenCookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: REFRESH_TOKEN_MAX_AGE_SECONDS,
  };
}

export function createExpiredCookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 0,
  };
}

export function sessionToAuthTokens(session: Session): AuthTokens {
  return {
    accessToken: session.access_token,
    refreshToken: session.refresh_token,
  };
}

const DEFAULT_NEXT_PATH = '/watchlist';
// Only used to resolve a path the way a browser would. Never requested.
const NEXT_PATH_BASE = 'http://moviecal.invalid';

export function sanitizeNextPath(value: string | null | undefined): string {
  // Browsers read "\" as "/" and drop tabs and newlines, so "/\host" and
  // "/<tab>/host" both lead to another site.
  // "//host" is rejected here because a malformed one, such as "//[", would make
  // the URL parser below throw.
  if (!value || !value.startsWith('/') || value.startsWith('//') || /[\\\u0000-\u001f\u007f]/.test(value)) {
    return DEFAULT_NEXT_PATH;
  }

  // Catches dot segments such as "/..//host" that resolve to a path starting
  // with "//".
  const url = new URL(value, NEXT_PATH_BASE);

  if (url.origin !== NEXT_PATH_BASE || url.pathname.startsWith('//')) {
    return DEFAULT_NEXT_PATH;
  }

  return value;
}
