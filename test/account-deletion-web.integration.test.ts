import { generateKeyPairSync } from 'node:crypto';

import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { GET } from '../src/app/auth/[provider]/callback/route';
import { POST } from '../src/app/auth/delete-account/route';
import * as deleteAccountRoute from '../src/app/auth/delete-account/route';
import { ACCESS_TOKEN_COOKIE, REFRESH_TOKEN_COOKIE } from '../src/lib/auth/cookies';
import { flowCookieName } from '../src/lib/auth/social-flow';

const SITE = 'https://moviecal.test';
const FLOW_COOKIE = flowCookieName('apple');
const USER_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_ID = '22222222-2222-4222-8222-222222222222';
const APPLE_USER = '001234.apple.user';
const APPLE_TOKEN = 'website-apple-secret';
const ACCOUNT = `${SITE}/settings/account`;

const WHOAMI = 'GET /auth/v1/user';
const REFRESH = 'POST /auth/v1/token?refresh_token';
const RETURN = 'POST /auth/v1/token?pkce';
const SETTINGS = 'GET /auth/v1/settings';
const removalOf = (id: string) => `DELETE /auth/v1/admin/users/${id}`;
const REMOVAL = removalOf(USER_ID);
const APPLE_EXCHANGE = 'POST /auth/token';
const APPLE_REVOCATION = 'POST /auth/revoke';
const LISTS = 'GET /rest/v1/watchlists';
const MEMBERSHIPS = 'GET /rest/v1/watchlist_memberships';

const json = (body: unknown, status = 200) => Response.json(body, { status });
const identity = (provider: string, sub: string) => ({ id: sub, provider, identity_data: { sub } });
const account = (id: string, ...providers: string[]) => ({
  id,
  aud: 'authenticated',
  email: 'departing@example.com',
  app_metadata: { providers },
  identities: providers.map((provider) => identity(provider, provider === 'apple' ? APPLE_USER : id)),
});
const session = (user: unknown, extra: object = {}) => json({
  access_token: 'new-access',
  refresh_token: 'new-refresh',
  token_type: 'bearer',
  expires_in: 3600,
  user,
  ...extra,
});

let answers: Record<string, () => Response>;
let calls: { key: string; body: string }[];
let logs: string;

const called = (key: string) => calls.some((call) => call.key === key);
const removals = () => calls.filter(({ key }) => key.startsWith('DELETE'));

beforeEach(() => {
  calls = [];
  logs = '';
  answers = {
    [WHOAMI]: () => json(account(USER_ID, 'email', 'apple')),
    [SETTINGS]: () => json({ external: { apple: true }, disable_signup: false }),
    [RETURN]: () => session(account(USER_ID, 'email', 'apple'), { provider_refresh_token: APPLE_TOKEN }),
    [REMOVAL]: () => json({}),
    [APPLE_EXCHANGE]: () => json({
      id_token: `h.${Buffer.from(JSON.stringify({ sub: APPLE_USER })).toString('base64url')}.s`,
    }),
    [APPLE_REVOCATION]: () => new Response(null, { status: 200 }),
  };

  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.example.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon-key');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-key');
  vi.stubEnv(
    'APPLE_SIGN_IN_PRIVATE_KEY',
    generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey
      .export({ format: 'pem', type: 'pkcs8' }).toString(),
  );

  for (const level of ['error', 'warn'] as const) {
    vi.spyOn(console, level).mockImplementation((...parts) => { logs += JSON.stringify(parts); });
  }

  vi.stubGlobal('fetch', async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(input);
    const grant = url.searchParams.get('grant_type');
    const key = `${init.method ?? 'GET'} ${url.pathname}${grant ? `?${grant}` : ''}`;

    calls.push({ key, body: String(init.body ?? '') });

    if (!answers[key]) {
      throw new Error(`Unexpected request: ${key}`);
    }

    return answers[key]();
  });
});

afterEach(() => {
  expect(logs).not.toContain(APPLE_TOKEN);
  expect(logs).not.toContain('departing@example.com');

  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function submit({
  fields = {},
  origin = SITE,
  signedIn = true,
}: { fields?: Record<string, string>; origin?: string | null; signedIn?: boolean } = {}) {
  return POST(new NextRequest(`${SITE}/auth/delete-account`, {
    method: 'POST',
    body: new URLSearchParams(fields),
    headers: {
      host: 'moviecal.test',
      'x-forwarded-proto': 'https',
      ...(origin ? { origin } : {}),
      ...(signedIn ? { cookie: `${ACCESS_TOKEN_COOKIE}=a; ${REFRESH_TOKEN_COOKIE}=r` } : {}),
    },
  }));
}

function returnFromApple(query: string, flowCookie?: string) {
  return GET(
    new NextRequest(`${SITE}/auth/apple/callback?${query}`, {
      headers: flowCookie ? { cookie: `${FLOW_COOKIE}=${encodeURIComponent(flowCookie)}` } : {},
    }),
    { params: Promise.resolve({ provider: 'apple' }) },
  );
}

const startWithApple = async () => (await submit()).cookies.get(FLOW_COOKIE)!.value;

function expectSignedOut(response: Response & { cookies: any }) {
  for (const name of [ACCESS_TOKEN_COOKIE, REFRESH_TOKEN_COOKIE]) {
    expect(response.cookies.get(name)).toMatchObject({ value: '', maxAge: 0 });
  }
}

describe('POST /auth/delete-account', () => {
  it.each([
    ['another site', 'https://evil.example'],
    ['another address on the same domain', 'https://other.moviecal.test'],
    ['the same address without encryption', 'http://moviecal.test'],
    ['a page that hides its address', 'null'],
    ['nowhere', null],
  ])('refuses a form from %s', async (_, origin) => {
    for (const fields of [{}, { apple: 'skip' }]) {
      const response = await submit({ origin, fields });

      expect(response.status).toBe(403);
      expect(response.cookies.getAll()).toEqual([]);
    }

    expect(calls).toEqual([]);
  });

  it('cannot be reached by a link', () => {
    expect(Object.keys(deleteAccountRoute)).toEqual(['POST']);
  });

  it('asks someone signed out to sign in', async () => {
    const response = await submit({ signedIn: false });

    expect(response.headers.get('location')).toBe(`${SITE}/sign-in?next=%2Fsettings%2Faccount`);
    expect(calls).toEqual([]);
  });

  it('deletes an account without Apple right away and signs out', async () => {
    answers[WHOAMI] = () => json(account(USER_ID, 'email', 'google'));

    const response = await submit();

    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe(`${SITE}/account-deleted?apple=none&google=connected`);
    expect(removals()).toHaveLength(1);
    expect(called(REMOVAL)).toBe(true);
    expectSignedOut(response);
  });

  it('stays signed in and says so when deleting fails', async () => {
    answers[WHOAMI] = () => json(account(USER_ID, 'email'));
    answers[REMOVAL] = () => json({ message: 'down' }, 500);

    const response = await submit();

    expect(response.headers.get('location')).toBe(`${ACCOUNT}?error=failed`);
    expect(response.cookies.getAll()).toEqual([]);
  });

  it('sends someone who uses Apple there first, deleting nothing', async () => {
    const response = await submit();
    const target = new URL(response.headers.get('location')!);

    expect(response.status).toBe(303);
    expect(target.pathname).toBe('/auth/v1/authorize');
    expect(target.searchParams.get('provider')).toBe('apple');
    expect(target.searchParams.get('redirect_to')).toBe(`${SITE}/auth/apple/callback`);
    expect(JSON.parse(response.cookies.get(FLOW_COOKIE)!.value)).toMatchObject({ deletingUserId: USER_ID });
    expect(response.cookies.get(FLOW_COOKIE)).toMatchObject({ httpOnly: true, sameSite: 'lax' });
    expect(removals()).toEqual([]);
  });

  it('keeps a session that was renewed on the way to Apple', async () => {
    answers[WHOAMI] = () => json({ code: 'bad_jwt', message: 'expired' }, 403);
    answers[REFRESH] = () => session(account(USER_ID, 'apple'));

    const response = await submit();

    expect(response.cookies.get(ACCESS_TOKEN_COOKIE)?.value).toBe('new-access');
    expect(response.cookies.get(REFRESH_TOKEN_COOKIE)?.value).toBe('new-refresh');
  });

  it('deletes without Apple when asked', async () => {
    const response = await submit({ fields: { apple: 'skip' } });

    expect(response.headers.get('location')).toBe(`${SITE}/account-deleted?apple=manual`);
    expect(called(REMOVAL)).toBe(true);
    expect(called(APPLE_EXCHANGE)).toBe(false);
    expectSignedOut(response);
  });

  it('deletes nothing when Apple is unavailable', async () => {
    answers[SETTINGS] = () => json({ external: { apple: false } });

    expect((await submit()).headers.get('location')).toBe(`${ACCOUNT}?error=apple-unavailable`);
    expect(removals()).toEqual([]);
  });
});

describe('returning from Apple to delete an account', () => {
  it('revokes Apple access, deletes the account and signs out', async () => {
    const response = await returnFromApple('code=one-time', await startWithApple());

    expect(response.headers.get('location')).toBe(`${SITE}/account-deleted?apple=revoked`);
    expect(called(REMOVAL)).toBe(true);
    expectSignedOut(response);
    expect(response.cookies.get(FLOW_COOKIE)).toMatchObject({ value: '', maxAge: 0 });

    const revocation = new URLSearchParams(calls.find(({ key }) => key === APPLE_REVOCATION)!.body);

    expect(revocation.get('token')).toBe(APPLE_TOKEN);
    expect(revocation.get('client_id')).toBe('com.pelvicsorcerer.moviecal.web');
    expect(JSON.stringify([...response.headers])).not.toContain(APPLE_TOKEN);
  });

  it('still deletes when Apple sends nothing to revoke', async () => {
    answers[RETURN] = () => session(account(USER_ID, 'apple'));

    const response = await returnFromApple('code=one-time', await startWithApple());

    expect(response.headers.get('location')).toBe(`${SITE}/account-deleted?apple=manual`);
    expect(called(REMOVAL)).toBe(true);
  });

  it.each([
    ['cancelling', 'error=user_cancelled_authorize', 'apple-unfinished'],
    ['an Apple account nobody here uses', 'error=access_denied&error_code=signup_disabled', 'apple-different'],
  ])('deletes nothing after %s', async (_, query, problem) => {
    const response = await returnFromApple(query, await startWithApple());

    expect(response.headers.get('location')).toBe(`${ACCOUNT}?error=${problem}`);
    expect(response.cookies.get(ACCESS_TOKEN_COOKIE)).toBeUndefined();
    expect(response.cookies.get(FLOW_COOKIE)).toMatchObject({ value: '', maxAge: 0 });
    expect(removals()).toEqual([]);
  });

  it('deletes nothing for a code that was used or expired', async () => {
    answers[RETURN] = () => json({ code: 'flow_state_expired', msg: 'expired' }, 403);

    const response = await returnFromApple('code=old', await startWithApple());

    expect(response.headers.get('location')).toBe(`${ACCOUNT}?error=apple-unfinished`);
    expect(removals()).toEqual([]);
  });

  it('deletes nothing in a browser that did not ask, or asked too long ago', async () => {
    const response = await returnFromApple('code=one-time');

    expect(response.headers.get('location')).toContain('/sign-in?error=apple-failed');
    expect(calls).toEqual([]);
  });

  it('deletes nothing when another account in use comes back', async () => {
    answers[RETURN] = () => session(account(OTHER_ID, 'apple'), { provider_refresh_token: APPLE_TOKEN });
    answers[LISTS] = () => json([{ id: 'list-1' }]);
    answers[MEMBERSHIPS] = () => json([]);

    const response = await returnFromApple('code=one-time', await startWithApple());

    expect(response.headers.get('location')).toBe(`${ACCOUNT}?error=apple-different`);
    expect(response.cookies.get(ACCESS_TOKEN_COOKIE)).toBeUndefined();
    expect(removals()).toEqual([]);
    expect(called(APPLE_REVOCATION)).toBe(false);
  });

  it('removes only the unused account that the wrong Apple account just made', async () => {
    answers[RETURN] = () => session(account(OTHER_ID, 'apple'));
    answers[LISTS] = () => json([]);
    answers[MEMBERSHIPS] = () => json([]);
    answers[removalOf(OTHER_ID)] = () => json({});

    const response = await returnFromApple('code=one-time', await startWithApple());

    expect(response.headers.get('location')).toBe(`${ACCOUNT}?error=apple-different`);
    expect(removals().map(({ key }) => key)).toEqual([removalOf(OTHER_ID)]);
  });
});
