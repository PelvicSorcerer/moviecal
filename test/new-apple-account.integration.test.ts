import { NextRequest } from 'next/server';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { GET } from '../src/app/auth/[provider]/callback/route';
import { POST } from '../src/app/auth/[provider]/create/route';
import NewAccountPage from '../src/app/auth/[provider]/new/page';
import { POST as START } from '../src/app/auth/[provider]/route';
import { POST as signIn } from '../src/app/auth/sign-in/route';
import { ACCESS_TOKEN_COOKIE, REFRESH_TOKEN_COOKIE } from '../src/lib/auth/cookies';
import { newAccountCookieName, readNewAccount } from '../src/lib/auth/new-social-account';
import { flowCookieName } from '../src/lib/auth/social-flow';

const APPLE_FLOW_COOKIE = flowCookieName('apple');
const NEW_APPLE_ACCOUNT_COOKIE = newAccountCookieName('apple');
const params = { params: Promise.resolve({ provider: 'apple' }) };
const pageCookies = new Map<string, string>();

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (pageCookies.has(name) ? { value: pageCookies.get(name) } : undefined),
  }),
}));

const NEW_USER_ID = '11111111-1111-4111-8111-111111111111';
const EXISTING_USER_ID = '22222222-2222-4222-8222-222222222222';
const APPLE_URL = 'https://appleid.apple.com/auth/authorize?state=abc';
const pending = JSON.stringify({ refreshToken: 'apple-refresh', nextPath: '/watchlist/invite/abc' });

function session(name: string, id: string, providers: string[]) {
  return {
    access_token: `${name}-access`,
    refresh_token: `${name}-refresh`,
    token_type: 'bearer',
    expires_in: 3600,
    user: {
      id,
      aud: 'authenticated',
      app_metadata: { provider: providers[0], providers },
      identities: providers.map((provider) => ({ provider })),
    },
  };
}

const json = (body: unknown, status = 200) => Response.json(body, { status });

let answers: Record<string, () => Response>;
let calls: { key: string; authorization: string | null; body: any }[];

const callsTo = (key: string) => calls.filter((call) => call.key === key);
const deletions = () => calls.filter(({ key }) => key.startsWith('DELETE '));

beforeEach(() => {
  calls = [];
  pageCookies.clear();
  answers = {
    'POST /auth/v1/token?pkce': () => json(session('apple', NEW_USER_ID, ['apple'])),
    'POST /auth/v1/token?refresh_token': () => json(session('resumed', NEW_USER_ID, ['apple'])),
    'POST /auth/v1/token?password': () => json(session('password', EXISTING_USER_ID, ['email'])),
    'GET /auth/v1/user/identities/authorize': () => json({ url: APPLE_URL }),
    'GET /rest/v1/watchlists': () => json([]),
    'GET /rest/v1/watchlist_memberships': () => json([]),
    'POST /rest/v1/rpc/ensure_personal_watchlist_for_user': () => json('watchlist-1'),
    [`DELETE /auth/v1/admin/users/${NEW_USER_ID}`]: () => json({}),
  };

  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.example.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon-key');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-key');
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('fetch', async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(input);
    const grant = url.searchParams.get('grant_type');
    const key = `${init.method ?? 'GET'} ${url.pathname}${grant ? `?${grant}` : ''}`;

    calls.push({
      key,
      authorization: new Headers(init.headers).get('authorization'),
      body: init.body ? JSON.parse(String(init.body)) : null,
    });

    if (!answers[key]) {
      throw new Error(`Unexpected request: ${key}`);
    }

    return answers[key]();
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function request(path: string, cookies: Record<string, string> = {}, fields?: Record<string, string>) {
  return new NextRequest(`http://localhost${path}`, {
    method: fields ? 'POST' : 'GET',
    headers: {
      cookie: Object.entries(cookies)
        .map(([name, value]) => `${name}=${encodeURIComponent(value)}`)
        .join('; '),
    },
    body: fields ? new URLSearchParams(fields) : undefined,
  });
}

const returnFromApple = () =>
  GET(
    request('/auth/apple/callback?code=one-time', {
      [APPLE_FLOW_COOKIE]: JSON.stringify({ verifier: '"v"', nextPath: '/watchlist/invite/abc' }),
    }),
    params,
  );
const create = (cookie = pending) =>
  POST(request('/auth/apple/create', { [NEW_APPLE_ACCOUNT_COOKIE]: cookie }, {}), params);
const connect = () =>
  signIn(
    request('/auth/sign-in', { [NEW_APPLE_ACCOUNT_COOKIE]: pending }, {
      email: 'adam@example.com',
      password: 'secret',
      next: '/watchlist/invite/abc',
      connect: 'apple',
    }),
  );

function errorIn(response: Response) {
  return new URL(response.headers.get('location')!).searchParams.get('error');
}

describe('returning from Apple with sign-ups on', () => {
  it('asks about a new account instead of signing in', async () => {
    const response = await returnFromApple();
    const cookie = response.cookies.get(NEW_APPLE_ACCOUNT_COOKIE);

    expect(response.headers.get('location')).toBe('http://localhost/auth/apple/new');
    expect(response.cookies.get(ACCESS_TOKEN_COOKIE)).toBeUndefined();
    expect(response.cookies.get(REFRESH_TOKEN_COOKIE)).toBeUndefined();
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'lax', path: '/auth' });
    expect(JSON.parse(cookie!.value)).toEqual(JSON.parse(pending));
  });

  it.each(['watchlists', 'watchlist_memberships'])(
    'signs in to an Apple-only account that has %s',
    async (table) => {
      answers[`GET /rest/v1/${table}`] = () => json([{ id: 'row-1' }]);

      const response = await returnFromApple();

      expect(response.headers.get('location')).toBe('http://localhost/watchlist/invite/abc');
      expect(response.cookies.get(ACCESS_TOKEN_COOKIE)?.value).toBe('apple-access');
    },
  );

  it('signs in to an account that also has a password, without asking', async () => {
    answers['POST /auth/v1/token?pkce'] = () =>
      json(session('apple', EXISTING_USER_ID, ['email', 'apple']));

    const response = await returnFromApple();

    expect(response.cookies.get(ACCESS_TOKEN_COOKIE)?.value).toBe('apple-access');
    expect(callsTo('GET /rest/v1/watchlists')).toHaveLength(0);
  });

  it('does not sign in when it cannot tell whether the account is new', async () => {
    answers['GET /rest/v1/watchlists'] = () => json({ message: 'down' }, 400);

    const response = await returnFromApple();

    expect(errorIn(response)).toBe('auth-unavailable');
    expect(response.cookies.get(ACCESS_TOKEN_COOKIE)).toBeUndefined();
  });
});

describe('the question page', () => {
  it('offers both choices and keeps the page to return to', async () => {
    pageCookies.set(NEW_APPLE_ACCOUNT_COOKIE, pending);

    const html = renderToStaticMarkup(await NewAccountPage(params));

    expect(html).toContain('action="/auth/apple/create"');
    expect(html).toContain('/sign-in?connect=apple&amp;next=%2Fwatchlist%2Finvite%2Fabc');
    expect(html).not.toContain('apple-refresh');
  });

  it('goes to the sign-in page when there is nothing to ask', async () => {
    await expect(NewAccountPage(params)).rejects.toMatchObject({
      digest: expect.stringContaining('/sign-in'),
    });
  });
});

describe('creating the account', () => {
  it('keeps it by creating its watchlist, then signs in', async () => {
    const response = await create();
    const [ensure] = callsTo('POST /rest/v1/rpc/ensure_personal_watchlist_for_user');

    expect(ensure.body).toEqual({ target_user_id: NEW_USER_ID });
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe('http://localhost/watchlist/invite/abc');
    expect(response.cookies.get(ACCESS_TOKEN_COOKIE)?.value).toBe('resumed-access');
    expect(response.cookies.get(NEW_APPLE_ACCOUNT_COOKIE)).toMatchObject({ value: '', maxAge: 0 });
  });

  it('refuses without the cookie', async () => {
    const response = await create('');

    expect(errorIn(response)).toBe('apple-failed');
    expect(calls).toHaveLength(0);
  });

  it.each([
    ['an expired sign-in', 'POST /auth/v1/token?refresh_token', 'apple-failed'],
    ['a failure to keep it', 'POST /rest/v1/rpc/ensure_personal_watchlist_for_user', 'auth-unavailable'],
  ])('does not sign in after %s', async (_name, key, error) => {
    answers[key] = () => json({ code: 'refresh_token_not_found', message: 'no' }, 400);

    const response = await create();

    expect(errorIn(response)).toBe(error);
    expect(response.cookies.get(ACCESS_TOKEN_COOKIE)).toBeUndefined();
  });
});

describe('connecting the account someone already has', () => {
  it('removes the unused account, then connects Apple to the existing one', async () => {
    const response = await connect();
    const keys = calls.map(({ key }) => key);
    const removal = `DELETE /auth/v1/admin/users/${NEW_USER_ID}`;
    const link = 'GET /auth/v1/user/identities/authorize';

    expect(deletions().map(({ key }) => key)).toEqual([removal]);
    expect(keys.indexOf(removal)).toBeLessThan(keys.indexOf(link));
    expect(callsTo(link)[0].authorization).toBe('Bearer password-access');
    expect(response.headers.get('location')).toBe(APPLE_URL);
    expect(response.cookies.get(NEW_APPLE_ACCOUNT_COOKIE)).toMatchObject({ value: '', maxAge: 0 });
  });

  it('removes nothing after a wrong password, and lets the person try again', async () => {
    answers['POST /auth/v1/token?password'] = () => json({ code: 'invalid_credentials' }, 400);

    const response = await connect();

    expect(response.headers.get('location')).toContain('error=invalid-credentials');
    expect(response.headers.get('location')).toContain('connect=apple');
    expect(response.cookies.get(NEW_APPLE_ACCOUNT_COOKIE)).toBeUndefined();
    expect(deletions()).toHaveLength(0);
  });

  it.each([
    ['owns a watchlist', 'GET /rest/v1/watchlists', () => json([{ id: 'w' }]), 'apple-in-use'],
    ['belongs to a watchlist', 'GET /rest/v1/watchlist_memberships', () => json([{ id: 'm' }]), 'apple-in-use'],
    [
      'has another way to sign in',
      'POST /auth/v1/token?refresh_token',
      () => json(session('resumed', NEW_USER_ID, ['apple', 'email'])),
      'apple-in-use',
    ],
    [
      'is the account just signed in to',
      'POST /auth/v1/token?refresh_token',
      () => json(session('resumed', EXISTING_USER_ID, ['apple'])),
      'apple-in-use',
    ],
    ['cannot be checked', 'GET /rest/v1/watchlists', () => json({ message: 'down' }, 400), 'auth-unavailable'],
    [
      'can no longer be resumed',
      'POST /auth/v1/token?refresh_token',
      () => json({ code: 'refresh_token_not_found', message: 'gone' }, 400),
      'apple-failed',
    ],
  ])('never removes an account that %s', async (_name, key, answer, error) => {
    answers[key] = answer;

    const response = await connect();

    expect(deletions()).toHaveLength(0);
    expect(callsTo('GET /auth/v1/user/identities/authorize')).toHaveLength(0);
    expect(errorIn(response)).toBe(error);
    expect(response.cookies.get(ACCESS_TOKEN_COOKIE)).toBeUndefined();
  });
});

it('answers only for providers it knows', async () => {
  const unknown = { params: Promise.resolve({ provider: 'github' }) };
  const notFound = { digest: expect.stringContaining('404') };

  await expect(START(request('/auth/github', {}, {}), unknown)).rejects.toMatchObject(notFound);
  await expect(GET(request('/auth/github/callback'), unknown)).rejects.toMatchObject(notFound);
  await expect(POST(request('/auth/github/create', {}, {}), unknown)).rejects.toMatchObject(notFound);
  await expect(NewAccountPage(unknown)).rejects.toMatchObject(notFound);
});

describe('readNewAccount', () => {
  it.each(['', 'not json', 'null', '{}', '{"refreshToken":""}', '{"refreshToken":7}'])(
    'ignores %j',
    (value) => {
      expect(readNewAccount({ get: () => ({ value }) }, 'apple')).toBeNull();
    },
  );

  it('never returns a path that leads to another site', () => {
    const value = JSON.stringify({ refreshToken: 'r', nextPath: '//evil.example.com' });

    expect(readNewAccount({ get: () => ({ value }) }, 'apple')?.nextPath).toBe('/watchlist');
  });
});
