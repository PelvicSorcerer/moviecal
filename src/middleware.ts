import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';

import { readAuthTokens } from './lib/auth/cookies';
import {
  hasE2EAuthenticatedSession,
  isE2ETestModeEnabled,
} from './lib/e2e/fixtures';
import {
  clearAuthCookies,
  redirectToSignIn,
  resolveAuthTokens,
  setAuthCookies,
} from './lib/auth/session';
import { SupabaseEnvironmentError } from './lib/supabase/env';

// Routes where expired tokens should be refreshed but unauthenticated visitors
// must NOT be redirected to sign-in (the page is publicly accessible).
const PUBLIC_REFRESH_PATHNAMES = new Set(['/search']);
const MOVIE_PAGE_PREFIX = '/movies/';

// Invite pages carry a bearer secret in their path. No cache may keep the page
// or its sign-in redirect, and the browser must not send the URL as a Referer
// to any asset, link target, or redirect destination.
const INVITE_PATH_PREFIX = '/watchlist/invite/';
const INVITE_PAGE_PRIVACY_HEADERS: Readonly<Record<string, string>> = {
  'Cache-Control': 'private, no-store, max-age=0',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow',
};

export async function middleware(request: NextRequest) {
  const response = await authenticate(request);

  if (request.nextUrl.pathname.startsWith(INVITE_PATH_PREFIX)) {
    for (const [name, value] of Object.entries(INVITE_PAGE_PRIVACY_HEADERS)) {
      response.headers.set(name, value);
    }
  }

  return response;
}

async function authenticate(request: NextRequest): Promise<NextResponse> {
  if (hasE2EAuthenticatedSession(request.cookies)) {
    return NextResponse.next();
  }

  const isPublicRoute = PUBLIC_REFRESH_PATHNAMES.has(request.nextUrl.pathname)
    || request.nextUrl.pathname.startsWith(MOVIE_PAGE_PREFIX);

  try {
    const auth = await resolveAuthTokens(readAuthTokens(request.cookies));

    if (!auth.user) {
      const response = isPublicRoute ? NextResponse.next() : redirectToSignIn(request);

      if (auth.shouldClearCookies) {
        clearAuthCookies(response);
      }

      return response;
    }

    const response = NextResponse.next();

    if (auth.refreshedSession) {
      setAuthCookies(response, auth.refreshedSession);
    }

    return response;
  } catch (error) {
    if (error instanceof SupabaseEnvironmentError) {
      if (isPublicRoute) {
        return NextResponse.next();
      }

      if (isE2ETestModeEnabled()) {
        return redirectToSignIn(request);
      }

      return redirectToSignIn(request, 'auth-unavailable');
    }

    throw error;
  }
}

export const config = {
  matcher: ['/watchlist/:path*', '/settings/account/:path*', '/settings/calendar/:path*', '/search', '/movies/:path+'],
};
