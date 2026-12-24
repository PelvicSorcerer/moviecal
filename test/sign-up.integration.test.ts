import { NextRequest } from 'next/server';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { POST as signIn } from '../src/app/auth/sign-in/route';
import CheckEmailPage from '../src/app/auth/sign-up/check-email/page';
import { GET as confirm } from '../src/app/auth/sign-up/confirm/route';
import { POST as resend } from '../src/app/auth/sign-up/resend/route';
import { POST as signUp } from '../src/app/auth/sign-up/route';
import HomePage from '../src/app/page';
import SignInPage from '../src/app/sign-in/page';
import SignUpPage from '../src/app/sign-up/page';
import { ACCESS_TOKEN_COOKIE } from '../src/lib/auth/cookies';
import { readPendingSignUp, SIGN_UP_COOKIE } from '../src/lib/auth/sign-up';

const pageCookies = new Map<string, string>();

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => (pageCookies.has(name) ? { value: pageCookies.get(name) } : undefined),
  }),
}));

const USER_ID = '11111111-1111-4111-8111-111111111111';
const EMAIL = 'new@example.com';
const NEXT = '/watchlist/invite/abc';
const SET_PASSWORD = `PUT /auth/v1/admin/users/${USER_ID}`;
const newUser = { id: USER_ID, aud: 'authenticated', email: EMAIL, identities: [{ provider: 'email' }] };
// What Supabase answers for an address that already has an account.
const madeUpUser = { ...newUser, id: '99999999-9999-4999-8999-999999999999', identities: [] };
const settings = {
  disable_signup: false,
  mailer_autoconfirm: false,
  external: { apple: true, email: true },
};
const json = (body: unknown, status = 200) => Response.json(body, { status });
const failure = (code: string, status = 400, extra = {}) => () => json({ error_code: code, msg: code, ...extra }, status);

let answers: Record<string, () => Response>;
let calls: { key: string; url: URL; authorization: string | null; body: any }[];

const callsTo = (key: string) => calls.filter((call) => call.key === key);

beforeEach(() => {
  calls = [];
  pageCookies.clear();
  answers = {
    'GET /auth/v1/settings': () => json(settings),
    'POST /auth/v1/signup': () => json(newUser),
    'POST /auth/v1/resend': () => json({}),
    [SET_PASSWORD]: () => json(newUser),
    'POST /auth/v1/token': () => json({
      access_token: 'new-access',
      refresh_token: 'new-refresh',
      token_type: 'bearer',
      expires_in: 3600,
      user: newUser,
    }),
  };

  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.example.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon-key');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-key');
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('fetch', async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(input);
    const key = `${init.method ?? 'GET'} ${url.pathname}`;

    calls.push({
      key,
      url,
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

function pendingCookie(overrides = {}) {
  return JSON.stringify({ email: EMAIL, nextPath: NEXT, verifier: '"old"', sentAt: 0, ...overrides });
}

function request(path: string, cookie = '', fields?: Record<string, string>) {
  return new NextRequest(`http://localhost${path}`, {
    method: fields ? 'POST' : 'GET',
    headers: cookie ? { cookie: `${SIGN_UP_COOKIE}=${encodeURIComponent(cookie)}` } : {},
    body: fields ? new URLSearchParams(fields) : undefined,
  });
}

const submit = (fields: Record<string, string> = {}, cookie = '') =>
  signUp(request('/auth/sign-up', cookie, {
    email: EMAIL,
    password: 'long enough',
    next: NEXT,
    ...fields,
  }));

const locationOf = (response: Response) => response.headers.get('location');
const pendingIn = (response: Awaited<ReturnType<typeof signUp>>) => readPendingSignUp(response.cookies);

describe('creating an account', () => {
  it('asks for a confirmation email and does not sign in', async () => {
    const response = await submit();
    const [call] = callsTo('POST /auth/v1/signup');

    expect(response.status).toBe(303);
    expect(locationOf(response)).toBe('http://localhost/auth/sign-up/check-email');
    expect(response.cookies.get(ACCESS_TOKEN_COOKIE)).toBeUndefined();
    expect(call.body).toMatchObject({ email: EMAIL, password: 'long enough', code_challenge_method: 's256' });
    expect(call.url.searchParams.get('redirect_to'))
      .toBe('http://localhost/auth/sign-up/confirm?next=%2Fwatchlist%2Finvite%2Fabc');
    expect(response.cookies.get(SIGN_UP_COOKIE)).toMatchObject({
      httpOnly: true, sameSite: 'lax', path: '/auth/sign-up',
    });
    expect(response.cookies.get(SIGN_UP_COOKIE)?.value).not.toContain('long enough');
    expect(pendingIn(response)).toMatchObject({ email: EMAIL, nextPath: NEXT, verifier: expect.any(String) });
  });

  it('replaces a password that someone else may have chosen for the address', async () => {
    await submit();

    const [call] = callsTo(SET_PASSWORD);

    expect(call.body).toEqual({ password: 'long enough' });
    expect(call.authorization).toBe('Bearer service-key');
  });

  it('answers the same for an address that has an account, and changes nothing', async () => {
    const forNew = await submit();

    calls = [];
    answers['POST /auth/v1/signup'] = () => json(madeUpUser);

    const forExisting = await submit();

    expect(calls.filter(({ key }) => key.includes('/admin/'))).toHaveLength(0);
    expect(forExisting.status).toBe(forNew.status);
    expect(locationOf(forExisting)).toBe(locationOf(forNew));
    expect(Object.keys(pendingIn(forExisting)!)).toEqual(Object.keys(pendingIn(forNew)!));
    expect(typeof pendingIn(forExisting)!.verifier).toBe('string');
  });

  it('never changes the password of a confirmed account', async () => {
    answers['POST /auth/v1/signup'] = () => json({ ...newUser, email_confirmed_at: '2026-01-01T00:00:00Z' });

    await submit();

    expect(callsTo(SET_PASSWORD)).toHaveLength(0);
  });

  it.each(['over_email_send_rate_limit', 'unexpected_failure', 'email_address_not_authorized'])(
    'does not show %s, which only an address without an account can get',
    async (code) => {
      answers['POST /auth/v1/signup'] = failure(code, code === 'unexpected_failure' ? 500 : 429);

      const response = await submit({}, pendingCookie());

      expect(locationOf(response)).toBe('http://localhost/auth/sign-up/check-email');
      expect(pendingIn(response)?.verifier).toBe('"old"');
    },
  );

  it.each([
    ['weak-password', failure('weak_password', 422, { weak_password: { reasons: ['characters'] } })],
    ['leaked-password', failure('weak_password', 422, { weak_password: { reasons: ['pwned'] } })],
    ['invalid-email', failure('email_address_invalid')],
    ['invalid-email', failure('validation_failed')],
    ['too-many-tries', failure('over_request_rate_limit', 429)],
    ['unavailable', () => new Response('down', { status: 503 })],
  ])('explains %s', async (error, answer) => {
    answers['POST /auth/v1/signup'] = answer;

    expect(locationOf(await submit()))
      .toBe(`http://localhost/sign-up?error=${error}&next=%2Fwatchlist%2Finvite%2Fabc`);
  });

  it('reports a password that could not be stored', async () => {
    answers[SET_PASSWORD] = failure('unexpected_failure', 500);

    expect(locationOf(await submit())).toContain('/sign-up?error=unavailable');
  });

  it.each([
    ['missing-fields', { email: '  ' }],
    ['missing-fields', { password: '' }],
    ['weak-password', { password: 'short' }],
    ['weak-password', { password: 'é'.repeat(40) }],
  ])('stops at %s without asking Supabase', async (error, fields) => {
    expect(locationOf(await submit(fields))).toContain(`/sign-up?error=${error}`);
    expect(callsTo('POST /auth/v1/signup')).toHaveLength(0);
  });

  it('refuses while sign-ups are off, also when they were just turned off', async () => {
    answers['POST /auth/v1/signup'] = failure('signup_disabled', 422);
    expect(locationOf(await submit())).toContain('/sign-in?error=sign-up-unavailable');

    calls = [];
    answers['GET /auth/v1/settings'] = () => json({ ...settings, disable_signup: true });
    expect(locationOf(await submit())).toContain('/sign-in?error=sign-up-unavailable');
    expect(callsTo('POST /auth/v1/signup')).toHaveLength(0);
  });

  it('creates nothing when the server key is missing', async () => {
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', '');

    expect(locationOf(await submit())).toContain('/sign-up?error=unavailable');
    expect(callsTo('POST /auth/v1/signup')).toHaveLength(0);
  });

  it.each(['//evil.example.com', '/\\evil.example.com', 'https://evil.example.com'])(
    'never carries next=%j to another site',
    async (next) => {
      const response = await submit({ next });
      const [call] = callsTo('POST /auth/v1/signup');

      expect(pendingIn(response)?.nextPath).toBe('/watchlist');
      expect(new URL(call.url.searchParams.get('redirect_to')!).searchParams.get('next')).toBe('/watchlist');
    },
  );
});

describe('sending the email again', () => {
  const again = (cookie: string) => resend(request('/auth/sign-up/resend', cookie, {}));

  it('sends to the address this browser signed up with, and keeps the new secret', async () => {
    const response = await again(pendingCookie());
    const [call] = callsTo('POST /auth/v1/resend');

    expect(call.body).toMatchObject({ type: 'signup', email: EMAIL, code_challenge: expect.any(String) });
    expect(call.url.searchParams.get('redirect_to')).toContain('/auth/sign-up/confirm?next=');
    expect(locationOf(response)).toContain('check-email?notice=sent');
    expect(pendingIn(response)?.verifier).not.toBe('"old"');
    expect(pendingIn(response)?.sentAt).toBeGreaterThan(0);
  });

  it('waits a minute between emails', async () => {
    const response = await again(pendingCookie({ sentAt: Date.now() - 1000 }));

    expect(locationOf(response)).toContain('check-email?notice=wait');
    expect(calls).toHaveLength(0);
  });

  it('answers the same when nothing was sent, and keeps the old secret', async () => {
    answers['POST /auth/v1/resend'] = failure('over_email_send_rate_limit', 429);

    const response = await again(pendingCookie());

    expect(locationOf(response)).toContain('check-email?notice=sent');
    expect(pendingIn(response)?.verifier).toBe('"old"');
  });

  it('goes back to the start without a sign-up to continue', async () => {
    expect(locationOf(await again(''))).toBe('http://localhost/sign-up');
    expect(calls).toHaveLength(0);
  });
});

describe('opening the emailed link', () => {
  const open = (query: string, cookie = pendingCookie()) =>
    confirm(request(`/auth/sign-up/confirm?next=${encodeURIComponent(NEXT)}${query}`, cookie));

  it('signs in in the same browser', async () => {
    const response = await open('&code=one-time');

    expect(callsTo('POST /auth/v1/token')[0].body).toEqual({ auth_code: 'one-time', code_verifier: 'old' });
    expect(locationOf(response)).toBe(`http://localhost${NEXT}`);
    expect(response.cookies.get(ACCESS_TOKEN_COOKIE)?.value).toBe('new-access');
    expect(response.cookies.get(SIGN_UP_COOKIE)).toMatchObject({ value: '', maxAge: 0 });
  });

  it('only confirms in another browser', async () => {
    const response = await open('&code=one-time', '');

    expect(locationOf(response)).toBe('http://localhost/sign-in?confirmed=1&next=%2Fwatchlist%2Finvite%2Fabc');
    expect(response.cookies.get(ACCESS_TOKEN_COOKIE)).toBeUndefined();
    expect(calls).toHaveLength(0);
  });

  it('asks to sign in when it is too late to do so automatically', async () => {
    answers['POST /auth/v1/token'] = failure('flow_state_expired', 422);

    const response = await open('&code=one-time');

    expect(locationOf(response)).toContain('/sign-in?confirmed=1');
    expect(response.cookies.get(ACCESS_TOKEN_COOKIE)).toBeUndefined();
  });

  it('explains a used or old link', async () => {
    const query = '&error=access_denied&error_code=otp_expired';

    expect(locationOf(await open(query))).toBe('http://localhost/auth/sign-up/check-email?notice=expired');
    expect(locationOf(await open(query, ''))).toContain('/sign-in?error=confirm-link-expired&next=%2Fwatchlist');
  });

  it('never leads to another site', async () => {
    const response = await confirm(
      request('/auth/sign-up/confirm?next=//evil.example.com&code=one-time', pendingCookie()),
    );

    expect(locationOf(response)).toBe('http://localhost/watchlist');
  });
});

describe('signing in before confirming the address', () => {
  it.each([{}, { connect: 'apple' }])('offers the email again %j', async (extra) => {
    answers['POST /auth/v1/token'] = failure('email_not_confirmed');

    const response = await signIn(request('/auth/sign-in', '', {
      email: EMAIL, password: 'long enough', next: NEXT, ...(extra as Record<string, string>),
    }));

    expect(locationOf(response)).toContain('/auth/sign-up/check-email?notice=unconfirmed');
    expect(pendingIn(response as never)).toEqual({ email: EMAIL, nextPath: NEXT, verifier: null, sentAt: 0 });
  });
});

describe('the pages', () => {
  const params = (values: Record<string, string>) => ({ searchParams: Promise.resolve(values) });
  const signUpHref = 'href="/sign-up';

  it('offers sign-up from sign-in and home while it is open', async () => {
    expect(renderToStaticMarkup(await SignInPage(params({ next: NEXT }))))
      .toContain('href="/sign-up?next=%2Fwatchlist%2Finvite%2Fabc"');
    expect(renderToStaticMarkup(await HomePage())).toContain(signUpHref);
  });

  it('offers it nowhere while it is closed', async () => {
    answers['GET /auth/v1/settings'] = () => json({ ...settings, disable_signup: true });

    expect(renderToStaticMarkup(await SignInPage(params({})))).not.toContain(signUpHref);
    expect(renderToStaticMarkup(await HomePage())).not.toContain(signUpHref);
    await expect(SignUpPage(params({}))).rejects.toMatchObject({
      digest: expect.stringContaining('error=sign-up-unavailable'),
    });
  });

  it('offers only Apple when addresses are not confirmed', async () => {
    answers['GET /auth/v1/settings'] = () => json({ ...settings, mailer_autoconfirm: true });

    const html = renderToStaticMarkup(await SignUpPage(params({})));

    expect(html).toContain('action="/auth/apple"');
    expect(html).not.toContain('action="/auth/sign-up"');
  });

  it('shows the address, and nothing secret, on the check-your-email page', async () => {
    pageCookies.set(SIGN_UP_COOKIE, pendingCookie({ verifier: 'the-secret' }));

    const html = renderToStaticMarkup(await CheckEmailPage(params({ notice: 'toString' })));

    expect(html).toContain(EMAIL);
    expect(html).not.toContain('the-secret');
  });

  it('sends the check-your-email page back to the start without a sign-up', async () => {
    await expect(CheckEmailPage(params({}))).rejects.toMatchObject({
      digest: expect.stringContaining('/sign-up'),
    });
  });
});

describe('readPendingSignUp', () => {
  it.each(['', 'not json', 'null', '{}', '{"email":""}', '{"email":7}'])('ignores %j', (value) => {
    expect(readPendingSignUp({ get: () => ({ value }) })).toBeNull();
  });
});
