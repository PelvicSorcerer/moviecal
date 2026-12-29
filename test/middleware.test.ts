import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { unstable_doesMiddlewareMatch } from 'next/experimental/testing/server';

import { ACCESS_TOKEN_COOKIE, REFRESH_TOKEN_COOKIE } from '../src/lib/auth/cookies';
import { SupabaseEnvironmentError } from '../src/lib/supabase/env';

// Mocks are declared with vi.hoisted so they are available before imports resolve.
const mocks = vi.hoisted(() => ({
  resolveAuthTokens: vi.fn(),
  hasE2EAuthenticatedSession: vi.fn(() => false),
  isE2ETestModeEnabled: vi.fn(() => false),
}));

vi.mock('../src/lib/auth/session', async () => {
  const actual = await vi.importActual<typeof import('../src/lib/auth/session')>(
    '../src/lib/auth/session',
  );

  return {
    ...actual,
    resolveAuthTokens: mocks.resolveAuthTokens,
  };
});

vi.mock('../src/lib/e2e/fixtures', async () => {
  const actual = await vi.importActual<typeof import('../src/lib/e2e/fixtures')>(
    '../src/lib/e2e/fixtures',
  );

  return {
    ...actual,
    hasE2EAuthenticatedSession: mocks.hasE2EAuthenticatedSession,
    isE2ETestModeEnabled: mocks.isE2ETestModeEnabled,
  };
});

// Static import — all tests share the same module instances so instanceof checks
// against SupabaseEnvironmentError work correctly without vi.resetModules().
import { config, middleware } from '../src/middleware';

function isPassThrough(response: { status: number }): boolean {
  return response.status !== 301
    && response.status !== 302
    && response.status !== 307
    && response.status !== 308;
}

describe('middleware public-route pass-through', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.hasE2EAuthenticatedSession.mockReturnValue(false);
    mocks.isE2ETestModeEnabled.mockReturnValue(false);
  });

  describe('/search — public route', () => {
    it('passes through unauthenticated visitors without redirecting or writing cookies', async () => {
      mocks.resolveAuthTokens.mockResolvedValue({
        user: null,
        refreshedSession: null,
        shouldClearCookies: false,
      });

      const request = new NextRequest('https://moviecal.test/search');
      const response = await middleware(request);

      expect(isPassThrough(response)).toBe(true);
      // No cookie writes on a plain pass-through
      expect(response.cookies.get(ACCESS_TOKEN_COOKIE)).toBeUndefined();
    });

    it('passes through a valid-token authenticated user without redirecting', async () => {
      mocks.resolveAuthTokens.mockResolvedValue({
        user: { id: 'user-123', email: 'user@example.com' },
        refreshedSession: null,
        shouldClearCookies: false,
      });

      const request = new NextRequest('https://moviecal.test/search');
      const response = await middleware(request);

      expect(isPassThrough(response)).toBe(true);
    });

    it('passes through and sets refreshed cookies when access token is expired but refresh token is valid', async () => {
      mocks.resolveAuthTokens.mockResolvedValue({
        user: { id: 'user-123', email: 'user@example.com' },
        refreshedSession: {
          accessToken: 'new-access-token',
          refreshToken: 'new-refresh-token',
          expiresIn: 3600,
        },
        shouldClearCookies: false,
      });

      const request = new NextRequest('https://moviecal.test/search');
      const response = await middleware(request);

      expect(isPassThrough(response)).toBe(true);
      // Refreshed cookies must be set on the response
      const accessCookie = response.cookies.get(ACCESS_TOKEN_COOKIE);
      expect(accessCookie).toBeDefined();
      expect(accessCookie?.value).toBe('new-access-token');
      const refreshCookie = response.cookies.get(REFRESH_TOKEN_COOKIE);
      expect(refreshCookie).toBeDefined();
      expect(refreshCookie?.value).toBe('new-refresh-token');
    });

    it('passes through and clears stale cookies when both tokens are expired', async () => {
      mocks.resolveAuthTokens.mockResolvedValue({
        user: null,
        refreshedSession: null,
        shouldClearCookies: true,
      });

      const request = new NextRequest('https://moviecal.test/search');
      const response = await middleware(request);

      expect(isPassThrough(response)).toBe(true);
      // Cleared cookies are present with empty value and maxAge 0
      const accessCookie = response.cookies.get(ACCESS_TOKEN_COOKIE);
      expect(accessCookie).toBeDefined();
      expect(accessCookie?.value).toBe('');
      const refreshCookie = response.cookies.get(REFRESH_TOKEN_COOKIE);
      expect(refreshCookie).toBeDefined();
      expect(refreshCookie?.value).toBe('');
      const setCookie = response.headers.get('set-cookie') ?? '';
      expect(setCookie).toMatch(/max-age=0/i);
    });

    it('passes through on SupabaseEnvironmentError without redirecting', async () => {
      mocks.resolveAuthTokens.mockRejectedValue(
        new SupabaseEnvironmentError('Supabase is not configured.'),
      );

      const request = new NextRequest('https://moviecal.test/search');
      const response = await middleware(request);

      expect(isPassThrough(response)).toBe(true);
    });
  });

  it('refreshes a session on a movie page, and lets visitors in', async () => {
    mocks.resolveAuthTokens.mockResolvedValue({
      user: null, refreshedSession: null, shouldClearCookies: false,
    });
    expect(isPassThrough(await middleware(new NextRequest('https://moviecal.test/movies/603')))).toBe(true);

    mocks.resolveAuthTokens.mockResolvedValue({
      user: { id: 'user-123' },
      refreshedSession: { accessToken: 'new-access-token', refreshToken: 'new', expiresIn: 3600 },
      shouldClearCookies: false,
    });
    const response = await middleware(new NextRequest('https://moviecal.test/movies/603'));
    expect(response.cookies.get(ACCESS_TOKEN_COOKIE)?.value).toBe('new-access-token');
  });

  describe('/watchlist — protected route', () => {
    it('redirects unauthenticated visitors to /sign-in', async () => {
      mocks.resolveAuthTokens.mockResolvedValue({
        user: null,
        refreshedSession: null,
        shouldClearCookies: false,
      });

      const request = new NextRequest('https://moviecal.test/watchlist');
      const response = await middleware(request);

      expect(isPassThrough(response)).toBe(false);
      expect(response.headers.get('location')).toContain('/sign-in');
    });

    it('redirects to /sign-in?error=auth-unavailable on SupabaseEnvironmentError', async () => {
      mocks.resolveAuthTokens.mockRejectedValue(
        new SupabaseEnvironmentError('Supabase is not configured.'),
      );

      const request = new NextRequest('https://moviecal.test/watchlist');
      const response = await middleware(request);

      expect(isPassThrough(response)).toBe(false);
      const location = response.headers.get('location') ?? '';
      expect(location).toContain('/sign-in');
      expect(location).toContain('error=auth-unavailable');
    });
  });

  describe('/watchlist/invite/:token — secret URL', () => {
    const INVITE_URL = 'https://moviecal.test/watchlist/invite/secret-invite-token-0123456789a';

    function expectPrivate(response: Response) {
      expect(response.headers.get('cache-control')).toBe('private, no-store, max-age=0');
      expect(response.headers.get('referrer-policy')).toBe('no-referrer');
      expect(response.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    }

    it('marks the page uncacheable and referrer-free for a signed-in visitor', async () => {
      mocks.resolveAuthTokens.mockResolvedValue({
        user: { id: 'user-123', email: 'user@example.com' },
        refreshedSession: null,
        shouldClearCookies: false,
      });

      const response = await middleware(new NextRequest(INVITE_URL));

      expect(isPassThrough(response)).toBe(true);
      expectPrivate(response);
    });

    it('keeps the sign-in redirect, which carries the token in `next`, private too', async () => {
      mocks.resolveAuthTokens.mockResolvedValue({
        user: null,
        refreshedSession: null,
        shouldClearCookies: false,
      });

      const response = await middleware(new NextRequest(INVITE_URL));

      expect(isPassThrough(response)).toBe(false);
      expect(response.headers.get('location')).toContain('/sign-in');
      expectPrivate(response);
    });

    it('applies the same headers to an E2E fixture session', async () => {
      mocks.hasE2EAuthenticatedSession.mockReturnValue(true);

      const response = await middleware(new NextRequest(INVITE_URL));

      expect(mocks.resolveAuthTokens).not.toHaveBeenCalled();
      expectPrivate(response);
    });

    it('leaves other watchlist pages alone', async () => {
      mocks.resolveAuthTokens.mockResolvedValue({
        user: { id: 'user-123', email: 'user@example.com' },
        refreshedSession: null,
        shouldClearCookies: false,
      });

      const response = await middleware(new NextRequest('https://moviecal.test/watchlist/invite'));

      expect(response.headers.get('referrer-policy')).toBeNull();
    });
  });
});

describe('/friends/join/:token — public secret URL', () => {
  const url = 'https://moviecal.test/friends/join/secret-invite-token-0123456789a';

  it.each([
    ['signed out', () => mocks.resolveAuthTokens.mockResolvedValue({
      user: null, refreshedSession: null, shouldClearCookies: false,
    })],
    ['signed in', () => mocks.resolveAuthTokens.mockResolvedValue({
      user: { id: 'user-123', email: 'user@example.com' }, refreshedSession: null, shouldClearCookies: false,
    })],
    ['sign-in unavailable', () => mocks.resolveAuthTokens.mockRejectedValue(
      new SupabaseEnvironmentError('Supabase is not configured.'),
    )],
  ])('opens without signing in, and stays private: %s', async (_, arrange) => {
    arrange();
    const response = await middleware(new NextRequest(url));

    expect(isPassThrough(response)).toBe(true);
    expect(response.headers.get('cache-control')).toBe('private, no-store, max-age=0');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    expect(response.headers.get('x-robots-tag')).toBe('noindex, nofollow');
  });
});

describe('/friends — protected route', () => {
  it.each(['/friends', '/friends/circle', '/friends/circles/film-club', '/friends/join'])('sends signed-out visitors to %s to sign in and back', async (path) => {
    mocks.resolveAuthTokens.mockResolvedValue({
      user: null, refreshedSession: null, shouldClearCookies: false,
    });
    const response = await middleware(new NextRequest(`https://moviecal.test${path}`));

    expect(response.headers.get('location'))
      .toBe(`https://moviecal.test/sign-in?next=${encodeURIComponent(path)}`);
  });
});

describe('middleware matcher', () => {
  const runsOn = (path: string) => unstable_doesMiddlewareMatch({
    config,
    url: `https://moviecal.test${path}`,
  });

  it('leaves the privacy policy and the last page after deleting an account public', () => {
    expect(runsOn('/privacy')).toBe(false);
    expect(runsOn('/account-deleted')).toBe(false);
  });

  it('still guards the watchlists and the account page', () => {
    expect(runsOn('/watchlist')).toBe(true);
    expect(runsOn('/settings/account')).toBe(true);
  });

  it('runs on friends pages, and not on friends routes', () => {
    expect(runsOn('/friends')).toBe(true);
    expect(runsOn('/friends/circle')).toBe(true);
    expect(runsOn('/api/friends')).toBe(false);
    expect(runsOn('/friends/join/secret')).toBe(true);
    expect(runsOn('/api/v1/friends/join')).toBe(false);
  });

  it('runs on movie pages, and not on the app\'s movie routes', () => {
    expect(runsOn('/movies/603')).toBe(true);
    expect(runsOn('/api/v1/movies/603')).toBe(false);
  });
});
