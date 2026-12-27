import { NextRequest } from 'next/server';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { GET } from '../src/app/auth/[provider]/callback/route';
import { POST } from '../src/app/auth/[provider]/route';
import { POST as signIn } from '../src/app/auth/sign-in/route';
import SignInPage from '../src/app/sign-in/page';
import { ACCESS_TOKEN_COOKIE, REFRESH_TOKEN_COOKIE } from '../src/lib/auth/cookies';
import { flowCookieName } from '../src/lib/auth/social-flow';

vi.mock('next/headers', () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined }) }));

const SUPABASE_URL = 'https://project.example.co';
const APPLE_FLOW_COOKIE = flowCookieName('apple');
const params = { params: Promise.resolve({ provider: 'apple' }) };
const APPLE_URL = 'https://appleid.apple.com/auth/authorize?state=abc';
const CALLBACK_URL = 'http://localhost/auth/apple/callback';

function session(name: string) {
  return {
    access_token: `${name}-access`,
    refresh_token: `${name}-refresh`,
    token_type: 'bearer',
    expires_in: 3600,
    user: { id: 'user-1', email: 'adam@example.com', aud: 'authenticated' },
  };
}

let settings: unknown;
let passwordAnswer: () => Response;
let linkAnswer: () => Response;
let exchangeAnswer: () => Response;
let calls: { url: URL; headers: Headers; body: any }[];

function callsTo(path: string) {
  return calls.filter(({ url }) => `${url.pathname}${url.search}`.startsWith(path));
}

beforeEach(() => {
  settings = { external: { apple: true }, disable_signup: true };
  passwordAnswer = () => Response.json(session('password'));
  linkAnswer = () => Response.json({ url: APPLE_URL });
  exchangeAnswer = () => Response.json(session('apple'));
  calls = [];

  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', SUPABASE_URL);
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon-key');
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.stubGlobal('fetch', async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(input);

    calls.push({
      url,
      headers: new Headers(init.headers),
      body: init.body ? JSON.parse(String(init.body)) : null,
    });

    switch (`${url.pathname}?${url.searchParams.get('grant_type') ?? ''}`) {
      case '/auth/v1/settings?':
        return Response.json(settings);
      case '/auth/v1/token?password':
        return passwordAnswer();
      case '/auth/v1/token?pkce':
        return exchangeAnswer();
      case '/auth/v1/user/identities/authorize?':
        return linkAnswer();
      default:
        throw new Error(`Unexpected request to ${url}`);
    }
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function post(path: string, fields: Record<string, string>): NextRequest {
  return new NextRequest(`http://localhost${path}`, { method: 'POST', body: new URLSearchParams(fields) });
}

function callback(query: string, flowCookie?: string): NextRequest {
  return new NextRequest(`${CALLBACK_URL}?${query}`, {
    headers: flowCookie ? { cookie: `${APPLE_FLOW_COOKIE}=${encodeURIComponent(flowCookie)}` } : {},
  });
}

const finishApple = (request: NextRequest) => GET(request, params);
const start = (next = '/settings/calendar') => POST(post('/auth/apple', { next }), params);
const connect = () =>
  signIn(post('/auth/sign-in', {
    email: 'adam@example.com',
    password: 'secret',
    next: '/settings/calendar',
    connect: 'apple',
  }));

describe('starting Apple sign-in', () => {
  it('sends the browser to Apple and keeps the secret in a locked-down cookie', async () => {
    const response = await start();
    const target = new URL(response.headers.get('location')!);

    expect(response.status).toBe(303);
    expect(target.origin + target.pathname).toBe(`${SUPABASE_URL}/auth/v1/authorize`);
    expect(target.searchParams.get('provider')).toBe('apple');
    expect(target.searchParams.get('redirect_to')).toBe(CALLBACK_URL);
    expect(target.searchParams.get('code_challenge')).toBeTruthy();
    expect(response.cookies.get(APPLE_FLOW_COOKIE)).toMatchObject({
      httpOnly: true,
      sameSite: 'lax',
      path: '/auth/apple',
    });
  });

  it('refuses when Apple is off', async () => {
    settings = { external: { apple: false }, disable_signup: true };

    const response = await start();

    expect(response.headers.get('location')).toBe(
      'http://localhost/sign-in?error=apple-unavailable&next=%2Fsettings%2Fcalendar',
    );
    expect(response.cookies.get(APPLE_FLOW_COOKIE)).toBeUndefined();
  });
});

describe('returning from Apple', () => {
  it('signs in with the session cookies and goes back to the page', async () => {
    const flowCookie = (await start()).cookies.get(APPLE_FLOW_COOKIE)!.value;
    const response = await finishApple(callback('code=one-time', flowCookie));

    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe('http://localhost/settings/calendar');
    expect(response.cookies.get(ACCESS_TOKEN_COOKIE)?.value).toBe('apple-access');
    expect(response.cookies.get(REFRESH_TOKEN_COOKIE)?.value).toBe('apple-refresh');
    expect(response.cookies.get(APPLE_FLOW_COOKIE)).toMatchObject({ value: '', maxAge: 0 });

    const [exchange] = callsTo('/auth/v1/token?grant_type=pkce');

    expect(exchange.body.auth_code).toBe('one-time');
    // The stored form is JSON, so this proves the secret survived the cookie.
    expect(JSON.parse(JSON.parse(flowCookie).verifier)).toBe(exchange.body.code_verifier);
  });

  it('does not leave the site for a crafted next', async () => {
    const flowCookie = (await start('/\\evil.example.com')).cookies.get(APPLE_FLOW_COOKIE)!.value;
    const response = await finishApple(callback('code=one-time', flowCookie));

    expect(response.headers.get('location')).toBe('http://localhost/watchlist');
  });

  it('refuses a code when this browser did not start the sign-in', async () => {
    const response = await finishApple(callback('code=someone-elses'));

    expect(response.headers.get('location')).toBe(
      'http://localhost/sign-in?error=apple-failed&next=%2Fwatchlist',
    );
    expect(response.cookies.get(ACCESS_TOKEN_COOKIE)).toBeUndefined();
    expect(callsTo('/auth/v1/token')).toHaveLength(0);
  });

  it.each([
    ['cancelling', 'error=user_cancelled_authorize'],
    ['a failure at Supabase', 'error=server_error&error_code=unexpected_failure'],
  ])('explains %s', async (_name, query) => {
    const flowCookie = (await start()).cookies.get(APPLE_FLOW_COOKIE)!.value;
    const response = await finishApple(callback(query, flowCookie));

    expect(response.headers.get('location')).toBe(
      'http://localhost/sign-in?error=apple-failed&next=%2Fsettings%2Fcalendar',
    );
  });

  it('explains an expired code', async () => {
    exchangeAnswer = () => Response.json({ code: 'flow_state_expired', msg: 'expired' }, { status: 403 });

    const flowCookie = (await start()).cookies.get(APPLE_FLOW_COOKIE)!.value;
    const response = await finishApple(callback('code=old', flowCookie));

    expect(new URL(response.headers.get('location')!).searchParams.get('error')).toBe('apple-failed');
    expect(response.cookies.get(ACCESS_TOKEN_COOKIE)).toBeUndefined();
  });

  it('offers to connect an Apple account that matches no moviecal account', async () => {
    const flowCookie = (await start()).cookies.get(APPLE_FLOW_COOKIE)!.value;
    const response = await finishApple(
      callback('error=access_denied&error_code=signup_disabled', flowCookie),
    );

    expect(response.headers.get('location')).toBe(
      'http://localhost/sign-in?error=apple-not-connected&next=%2Fsettings%2Fcalendar&connect=apple',
    );
  });
});

describe('connecting an Apple account', () => {
  it('explains an Apple account that another moviecal account uses', async () => {
    const started = await connect();
    const response = await finishApple(
      callback(
        'error=server_error&error_code=identity_already_exists',
        started.cookies.get(APPLE_FLOW_COOKIE)!.value,
      ),
    );

    expect(response.headers.get('location')).toBe(
      'http://localhost/sign-in?error=apple-in-use&next=%2Fsettings%2Fcalendar',
    );
  });

  it('signs in, connects Apple to that account, and only then sets the session', async () => {
    const response = await connect();

    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe(APPLE_URL);
    expect(response.cookies.get(ACCESS_TOKEN_COOKIE)).toBeUndefined();

    const [link] = callsTo('/auth/v1/user/identities/authorize');

    expect(link.headers.get('authorization')).toBe('Bearer password-access');
    expect(link.url.searchParams.get('provider')).toBe('apple');
    expect(link.url.searchParams.get('redirect_to')).toBe(CALLBACK_URL);

    const finished = await finishApple(
      callback('code=one-time', response.cookies.get(APPLE_FLOW_COOKIE)!.value),
    );

    expect(finished.headers.get('location')).toBe('http://localhost/settings/calendar');
    expect(finished.cookies.get(ACCESS_TOKEN_COOKIE)?.value).toBe('apple-access');
  });

  it('stays in connect mode after a wrong password', async () => {
    passwordAnswer = () => Response.json({ code: 'invalid_credentials', msg: 'no' }, { status: 400 });

    const response = await connect();

    expect(response.headers.get('location')).toBe(
      'http://localhost/sign-in?error=invalid-credentials&next=%2Fsettings%2Fcalendar&connect=apple',
    );
    expect(callsTo('/auth/v1/user/identities/authorize')).toHaveLength(0);
  });

  it('says so when connecting cannot start or finish', async () => {
    const started = await connect();
    const cancelled = await finishApple(
      callback('error=user_cancelled_authorize', started.cookies.get(APPLE_FLOW_COOKIE)!.value),
    );

    linkAnswer = () => Response.json({ code: 'manual_linking_disabled', msg: 'off' }, { status: 404 });

    for (const response of [cancelled, await connect()]) {
      expect(response.headers.get('location')).toBe(
        'http://localhost/sign-in?error=apple-connect-failed&next=%2Fsettings%2Fcalendar',
      );
      expect(response.cookies.get(ACCESS_TOKEN_COOKIE)).toBeUndefined();
    }
  });
});

describe('a refused password sign-in', () => {
  const plain = () =>
    signIn(post('/auth/sign-in', { email: 'adam@example.com', password: 'secret', next: '/settings/calendar' }));

  it.each([
    ['over_request_rate_limit', 429, 'too-many-tries'],
    ['invalid_credentials', 400, 'invalid-credentials'],
    ['email_not_confirmed', 400, 'invalid-credentials'],
    ['user_banned', 400, 'invalid-credentials'],
  ])('turns %s (%i) into %s, connecting or not', async (code, status, error) => {
    passwordAnswer = () => Response.json({ error_code: code, msg: code }, { status });

    const target = `http://localhost/sign-in?error=${error}&next=%2Fsettings%2Fcalendar`;
    const [signedOut, connecting] = [await plain(), await connect()];

    expect(signedOut.headers.get('location')).toBe(target);
    expect(connecting.headers.get('location')).toBe(`${target}&connect=apple`);
    expect(signedOut.cookies.get(ACCESS_TOKEN_COOKIE)).toBeUndefined();
    expect(callsTo('/auth/v1/user/identities/authorize')).toHaveLength(0);
  });
});

describe('sign-in page', () => {
  const render = async (params: Record<string, string> = {}) =>
    renderToStaticMarkup(await SignInPage({ searchParams: Promise.resolve(params) }));

  it('shows the Apple button only when it is available', async () => {
    expect(await render()).toContain('Continue with Apple');

    settings = { external: { apple: false }, disable_signup: true };
    expect(await render()).not.toContain('Apple');
  });

  it('turns the form into the connect step', async () => {
    const html = await render({ error: 'apple-not-connected', connect: 'apple' });

    expect(html).toContain('This Apple account isn’t connected yet');
    expect(html).toContain('name="connect" value="apple"');
    expect(html).toContain('Sign in and connect Apple');
    expect(html).not.toContain('Continue with Apple');
  });

  it('says to wait after too many tries, not that the password was wrong', async () => {
    const html = await render({ error: 'too-many-tries' });

    expect(html).toContain('There have been too many tries in a short time. Wait a few minutes, then try again.');
    expect(html).not.toContain('didn’t match');
  });

  it('ignores an unknown error', async () => {
    expect(await render({ error: 'toString' })).not.toContain('role="alert"');
  });
});
