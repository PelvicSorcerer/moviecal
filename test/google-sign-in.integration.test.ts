import { NextRequest } from 'next/server';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { GET } from '../src/app/auth/[provider]/callback/route';
import { POST as create } from '../src/app/auth/[provider]/create/route';
import NewAccountPage from '../src/app/auth/[provider]/new/page';
import { POST as start } from '../src/app/auth/[provider]/route';
import { POST as signIn } from '../src/app/auth/sign-in/route';
import SignInPage from '../src/app/sign-in/page';
import { ACCESS_TOKEN_COOKIE } from '../src/lib/auth/cookies';
import { newAccountCookieName } from '../src/lib/auth/new-social-account';
import { flowCookieName, type SocialFlow } from '../src/lib/auth/social-flow';

const pageCookies = new Map<string, string>();

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (pageCookies.has(name) ? { value: pageCookies.get(name) } : undefined),
  }),
}));

const NEW_USER = '11111111-1111-4111-8111-111111111111';
const EXISTING_USER = '22222222-2222-4222-8222-222222222222';
const GOOGLE_URL = 'https://accounts.google.com/o/oauth2/v2/auth?state=abc';
const NEXT = '/settings/calendar';
const DELETE_NEW_USER = `DELETE /auth/v1/admin/users/${NEW_USER}`;
const LINK = 'GET /auth/v1/user/identities/authorize';
const pending = { [newAccountCookieName('google')]: JSON.stringify({ refreshToken: 'google-refresh', nextPath: NEXT }) };

const params = (provider: string) => ({ params: Promise.resolve({ provider }) });
const json = (body: unknown, status = 200) => Response.json(body, { status });
const session = (name: string, id: string, providers: string[]) => ({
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
});

let answers: Record<string, (url: URL) => Response>;
let calls: { key: string; url: URL; authorization: string | null }[];

const callsTo = (key: string) => calls.filter((call) => call.key === key);

beforeEach(() => {
  calls = [];
  pageCookies.clear();
  // The existing account has only Apple, so it has no password to prove it with.
  answers = {
    'GET /auth/v1/settings': () => json({ external: { apple: true, google: true }, disable_signup: false }),
    'POST /auth/v1/token?pkce': () => json(session('apple', EXISTING_USER, ['apple'])),
    'POST /auth/v1/token?refresh_token': () => json(session('resumed', NEW_USER, ['google'])),
    'POST /auth/v1/token?password': () => json(session('password', EXISTING_USER, ['email'])),
    [LINK]: () => json({ url: GOOGLE_URL }),
    'GET /rest/v1/watchlists': (url) => json(url.search.includes(EXISTING_USER) ? [{ id: 'w' }] : []),
    'GET /rest/v1/watchlist_memberships': () => json([]),
    'POST /rest/v1/rpc/ensure_personal_watchlist_for_user': () => json('watchlist-1'),
    [DELETE_NEW_USER]: () => json({}),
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

    calls.push({ key, url, authorization: new Headers(init.headers).get('authorization') });

    if (!answers[key]) {
      throw new Error(`Unexpected request: ${key}`);
    }

    return answers[key](url);
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function request(path: string, cookies: Record<string, string>, fields?: Record<string, string>) {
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

function comeBack(provider: 'apple' | 'google', flow: Partial<SocialFlow> = {}, query = 'code=one-time') {
  return GET(
    request(`/auth/${provider}/callback?${query}`, {
      ...pending,
      [flowCookieName(provider)]: JSON.stringify({ verifier: '"v"', nextPath: NEXT, ...flow }),
    }),
    params(provider),
  );
}

const location = (response: Response) => response.headers.get('location');

describe('signing in with Google', () => {
  it('starts at Google, letting the person pick an account, and signs in on return', async () => {
    const started = await start(request('/auth/google', {}, { next: NEXT }), params('google'));
    const target = new URL(location(started)!);

    expect(target.searchParams.get('provider')).toBe('google');
    expect(target.searchParams.get('prompt')).toBe('select_account');
    expect(target.searchParams.get('redirect_to')).toBe('http://localhost/auth/google/callback');
    expect(started.cookies.get(flowCookieName('google'))).toMatchObject({ httpOnly: true, path: '/auth/google' });

    answers['POST /auth/v1/token?pkce'] = () => json(session('google', EXISTING_USER, ['email', 'google']));
    const finished = await comeBack('google');

    expect(location(finished)).toBe(`http://localhost${NEXT}`);
    expect(finished.cookies.get(ACCESS_TOKEN_COOKIE)?.value).toBe('google-access');
  });

  it('refuses while Google is off, and a return this browser did not start', async () => {
    answers['GET /auth/v1/settings'] = () => json({ external: { apple: true, google: false } });

    expect(location(await start(request('/auth/google', {}, { next: NEXT }), params('google'))))
      .toContain('error=google-unavailable');
    expect(location(await GET(request('/auth/google/callback?code=x', {}), params('google'))))
      .toContain('error=google-failed');
    expect(callsTo('POST /auth/v1/token?pkce')).toHaveLength(0);
  });

  it.each([[['google']], [['apple', 'google']]])('asks about an unused account with %j', async (providers) => {
    answers['POST /auth/v1/token?pkce'] = () => json(session('google', NEW_USER, providers));

    const response = await comeBack('google');

    expect(location(response)).toBe('http://localhost/auth/google/new');
    expect(response.cookies.get(ACCESS_TOKEN_COOKIE)).toBeUndefined();
    expect(response.cookies.get(newAccountCookieName('google'))?.value).toContain('google-refresh');
  });

  it('asks in Google’s name, and keeps the account when told to', async () => {
    pageCookies.set(newAccountCookieName('google'), Object.values(pending)[0]);

    const html = renderToStaticMarkup(await NewAccountPage(params('google')));

    expect(html).toContain('No moviecal account uses this Google account yet.');
    expect(html).toContain('action="/auth/google/create"');
    expect(html).toContain('/sign-in?connect=google&amp;');

    const response = await create(request('/auth/google/create', pending, {}), params('google'));

    expect(response.cookies.get(ACCESS_TOKEN_COOKIE)?.value).toBe('resumed-access');
  });

  it('answers only for providers it knows', async () => {
    const notFound = { digest: expect.stringContaining('404') };

    await expect(start(request('/auth/github', {}, {}), params('github'))).rejects.toMatchObject(notFound);
    await expect(GET(request('/auth/github/callback', {}), params('github'))).rejects.toMatchObject(notFound);
    await expect(create(request('/auth/github/create', {}, {}), params('github'))).rejects.toMatchObject(notFound);
    await expect(NewAccountPage(params('github'))).rejects.toMatchObject(notFound);
  });
});

describe('connecting Google to an existing account', () => {
  it('works with a password', async () => {
    const response = await signIn(request('/auth/sign-in', pending, {
      email: 'adam@example.com', password: 'secret', next: NEXT, connect: 'google',
    }));

    expect(callsTo(DELETE_NEW_USER)).toHaveLength(1);
    expect(callsTo(LINK)[0].url.searchParams.get('provider')).toBe('google');
    expect(location(response)).toBe(GOOGLE_URL);
  });

  it('works by signing in with Apple first, and hands over no session until Google is done', async () => {
    const started = await start(request('/auth/apple', pending, { next: NEXT, connect: 'google' }), params('apple'));
    const flow = JSON.parse(started.cookies.get(flowCookieName('apple'))!.value);

    expect(flow).toMatchObject({ thenConnect: 'google', nextPath: NEXT });

    const response = await comeBack('apple', flow);
    const order = calls.map(({ key }) => key);

    expect(order.indexOf(DELETE_NEW_USER)).toBeGreaterThan(-1);
    expect(order.indexOf(DELETE_NEW_USER)).toBeLessThan(order.indexOf(LINK));
    expect(callsTo(LINK)[0].authorization).toBe('Bearer apple-access');
    expect(callsTo(LINK)[0].url.searchParams.get('redirect_to')).toBe('http://localhost/auth/google/callback');
    expect(location(response)).toBe(GOOGLE_URL);
    expect(response.cookies.get(ACCESS_TOKEN_COOKIE)).toBeUndefined();
    expect(response.cookies.get(newAccountCookieName('google'))).toMatchObject({ value: '', maxAge: 0 });
    expect(response.cookies.get(flowCookieName('apple'))).toMatchObject({ value: '', maxAge: 0 });
    expect(JSON.parse(response.cookies.get(flowCookieName('google'))!.value))
      .toMatchObject({ connecting: true, thenConnect: null });
  });

  it.each([
    ['is new too', () => json([]), 'code=one-time', 'apple-no-account'],
    ['matches none while sign-ups are off', null, 'error_code=signup_disabled', 'apple-no-account'],
    ['sign-in is cancelled', null, 'error=user_cancelled_authorize', 'apple-failed'],
    ['cannot be checked', () => json({ message: 'down' }, 400), 'code=one-time', 'auth-unavailable'],
  ])('changes nothing and lets the person try again when the Apple account %s', async (_name, lists, query, error) => {
    answers['GET /rest/v1/watchlists'] = lists ?? answers['GET /rest/v1/watchlists'];

    const response = await comeBack('apple', { thenConnect: 'google' }, query);

    expect(location(response)).toBe(
      `http://localhost/sign-in?error=${error}&next=%2Fsettings%2Fcalendar&connect=google`,
    );
    expect(callsTo(DELETE_NEW_USER)).toHaveLength(0);
    expect(callsTo(LINK)).toHaveLength(0);
    expect(response.cookies.get(ACCESS_TOKEN_COOKIE)).toBeUndefined();
    expect(response.cookies.get(newAccountCookieName('google'))).toBeUndefined();
  });

  it('never removes an account that is in use', async () => {
    answers['POST /auth/v1/token?refresh_token'] = () => json(session('resumed', NEW_USER, ['google', 'email']));

    const response = await comeBack('apple', { thenConnect: 'google' });

    expect(location(response)).toContain('error=google-in-use');
    expect(callsTo(DELETE_NEW_USER)).toHaveLength(0);
    expect(callsTo(LINK)).toHaveLength(0);
  });
});

describe('the sign-in page', () => {
  const render = async (query: Record<string, string> = {}) =>
    renderToStaticMarkup(await SignInPage({ searchParams: Promise.resolve(query) }));

  it('offers each provider only while it is on', async () => {
    expect(await render()).toMatch(/Continue with Apple[\s\S]*Continue with Google/);

    answers['GET /auth/v1/settings'] = () => json({ external: { apple: true } });
    expect(await render()).not.toContain('Google');
    expect(await render({ connect: 'google' })).toContain('Sign in to moviecal');
  });

  it('lets the other provider prove the account when connecting', async () => {
    const html = await render({ connect: 'google', error: 'google-not-connected' });

    expect(html).toContain('Connect Google to your account');
    expect(html).toContain('This Google account isn’t connected yet');
    expect(html).toContain('action="/auth/apple"');
    expect(html.match(/name="connect" value="google"/g)).toHaveLength(2);
    expect(html).not.toContain('action="/auth/google"');
  });
});
