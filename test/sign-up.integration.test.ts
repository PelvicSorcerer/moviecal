import { readFileSync } from 'node:fs';

import { NextRequest } from 'next/server';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import CheckEmailPage from '../src/app/auth/sign-up/check-email/page';
import ConfirmPage from '../src/app/auth/sign-up/confirm/page';
import { POST as finish } from '../src/app/auth/sign-up/finish/route';
import { POST as resend } from '../src/app/auth/sign-up/resend/route';
import { POST as signUp } from '../src/app/auth/sign-up/route';
import HomePage from '../src/app/page';
import OpenAppPage from '../src/app/open-app/page';
import SignInPage from '../src/app/sign-in/page';
import SignUpPage from '../src/app/sign-up/page';
import { ACCESS_TOKEN_COOKIE, REFRESH_TOKEN_COOKIE } from '../src/lib/auth/cookies';
import { CONFIRMED_COOKIE, readConfirmedSignUp, readPendingSignUp, SIGN_UP_COOKIE } from '../src/lib/auth/sign-up';

const pageCookies = new Map<string, string>();
let userAgent = '';

vi.mock('next/headers', () => ({
  headers: async () => new Headers(),
  cookies: async () => ({
    get: (name: string) => (pageCookies.has(name) ? { value: pageCookies.get(name) } : undefined),
  }),
  headers: async () => new Headers({ 'user-agent': userAgent }),
}));

const USER_ID = '11111111-1111-4111-8111-111111111111';
const EMAIL = 'new@example.com';
const NEXT = '/watchlist/invite/abc';
const SET_PASSWORD = 'PUT /auth/v1/user';
const VERIFY = 'POST /auth/v1/verify';
const newUser = { id: USER_ID, aud: 'authenticated', email: EMAIL, identities: [{ provider: 'email' }] };
// What Supabase answers for an address that already has an account.
const madeUpUser = { ...newUser, id: '99999999-9999-4999-8999-999999999999', identities: [] };
const session = {
  access_token: 'new-access', refresh_token: 'new-refresh', token_type: 'bearer', expires_in: 3600, user: newUser,
};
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
  userAgent = '';
  answers = {
    'GET /auth/v1/settings': () => json(settings),
    'POST /auth/v1/signup': () => json(newUser),
    'POST /auth/v1/resend': () => json({}),
    [SET_PASSWORD]: () => json(newUser),
    [VERIFY]: () => json(session),
    'POST /auth/v1/token': () => json({ ...session, refresh_token: 'newer-refresh' }),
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
  return JSON.stringify({ email: EMAIL, nextPath: NEXT, sentAt: 0, ...overrides });
}

function request(path: string, cookie = '', fields?: Record<string, string>, name = SIGN_UP_COOKIE) {
  return new NextRequest(`http://localhost${path}`, {
    method: fields ? 'POST' : 'GET',
    headers: cookie ? { cookie: `${name}=${encodeURIComponent(cookie)}` } : {},
    body: fields ? new URLSearchParams(fields) : undefined,
  });
}

const submit = (fields: Record<string, string> = {}, cookie = '') =>
  signUp(request('/auth/sign-up', cookie, {
    email: EMAIL,
    next: NEXT,
    ...fields,
  }));

const locationOf = (response: Response) => response.headers.get('location');
const pendingIn = (response: Awaited<ReturnType<typeof signUp>>) => readPendingSignUp(response.cookies);

describe('asking for an account', () => {
  it('sends a confirmation email and does not sign in', async () => {
    const response = await submit();
    const [call] = callsTo('POST /auth/v1/signup');

    expect(response.status).toBe(303);
    expect(locationOf(response)).toBe('http://localhost/auth/sign-up/check-email');
    expect(response.cookies.get(ACCESS_TOKEN_COOKIE)).toBeUndefined();
    expect(call.body).toMatchObject({ email: EMAIL });
    // The email template adds the token with "&", so there must be a query.
    expect(call.url.searchParams.get('redirect_to'))
      .toBe('http://localhost/auth/sign-up/confirm?next=%2Fwatchlist%2Finvite%2Fabc');
    expect(response.cookies.get(SIGN_UP_COOKIE)).toMatchObject({
      httpOnly: true, sameSite: 'lax', path: '/auth/sign-up',
    });
    expect(pendingIn(response)).toMatchObject({ email: EMAIL, nextPath: NEXT });
  });

  it('gives Supabase a different unknown password each time, and touches nothing after the email', async () => {
    await submit({ password: 'typed by someone' });
    await submit({ password: 'typed by someone' });

    const [first, second] = callsTo('POST /auth/v1/signup').map((call) => call.body.password);

    expect(first.length).toBeGreaterThan(40);
    expect(Buffer.byteLength(first)).toBeLessThanOrEqual(72);
    expect(first).not.toBe(second);
    // Changing the user would cancel the link that was just sent.
    expect(calls.filter(({ key }) => !/signup|settings/.test(key))).toEqual([]);
  });

  it('answers the same for an address that has an account', async () => {
    const forNew = await submit();

    answers['POST /auth/v1/signup'] = () => json(madeUpUser);

    const forExisting = await submit();

    expect(forExisting.status).toBe(forNew.status);
    expect(locationOf(forExisting)).toBe(locationOf(forNew));
    expect(Object.keys(pendingIn(forExisting)!)).toEqual(Object.keys(pendingIn(forNew)!));
  });

  it.each(['over_email_send_rate_limit', 'unexpected_failure', 'email_address_not_authorized'])(
    'does not show %s, which only an address without an account can get',
    async (code) => {
      answers['POST /auth/v1/signup'] = failure(code, code === 'unexpected_failure' ? 500 : 429);

      expect(locationOf(await submit())).toBe('http://localhost/auth/sign-up/check-email');
    },
  );

  it.each([
    ['invalid-email', failure('email_address_invalid')],
    ['invalid-email', failure('validation_failed')],
    ['too-many-tries', failure('over_request_rate_limit', 429)],
    ['unavailable', () => new Response('down', { status: 503 })],
  ])('explains %s', async (error, answer) => {
    answers['POST /auth/v1/signup'] = answer;

    expect(locationOf(await submit()))
      .toBe(`http://localhost/sign-up?error=${error}&next=%2Fwatchlist%2Finvite%2Fabc`);
  });

  it('stops at an empty address without asking Supabase', async () => {
    expect(locationOf(await submit({ email: '  ' }))).toContain('/sign-up?error=invalid-email');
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

  it('sends to the address this browser signed up with, and starts the wait again', async () => {
    const response = await again(pendingCookie());
    const [call] = callsTo('POST /auth/v1/resend');

    expect(call.body).toMatchObject({ type: 'signup', email: EMAIL });
    expect(call.url.searchParams.get('redirect_to')).toContain('/auth/sign-up/confirm?next=');
    expect(locationOf(response)).toContain('check-email?notice=sent');
    expect(pendingIn(response)?.sentAt).toBeGreaterThan(0);
  });

  it('waits a minute between emails', async () => {
    const response = await again(pendingCookie({ sentAt: Date.now() - 1000 }));

    expect(locationOf(response)).toContain('check-email?notice=wait');
    expect(calls).toHaveLength(0);
  });

  it('answers the same when nothing was sent', async () => {
    answers['POST /auth/v1/resend'] = failure('over_email_send_rate_limit', 429);

    expect(locationOf(await again(pendingCookie()))).toContain('check-email?notice=sent');
  });

  it('goes back to the start without a sign-up to continue', async () => {
    expect(locationOf(await again(''))).toBe('http://localhost/sign-up');
    expect(calls).toHaveLength(0);
  });
});

describe('choosing a password from the emailed link', () => {
  const PASSWORD = 'long enough';
  const choose = (fields: Record<string, string> = {}, confirmed = '') =>
    finish(request('/auth/sign-up/finish', confirmed, {
      password: PASSWORD, next: NEXT, ...fields,
    }, CONFIRMED_COOKIE));
  const withLink = (fields = {}) => choose({ token_hash: 'one-time', ...fields });
  const confirmedCookie = JSON.stringify({ refreshToken: 'waiting', nextPath: NEXT });
  const weak = (reason: string) => failure('weak_password', 422, { weak_password: { reasons: [reason] } });

  it('confirms the address, then sets the password, then signs in', async () => {
    const response = await withLink();

    expect(calls.map(({ key }) => key)).toEqual([VERIFY, SET_PASSWORD]);
    expect(calls[0].body).toMatchObject({ type: 'signup', token_hash: 'one-time' });
    expect(calls[1]).toMatchObject({ authorization: 'Bearer new-access', body: { password: PASSWORD } });
    expect(locationOf(response)).toBe(`http://localhost${NEXT}`);
    expect(response.cookies.get(ACCESS_TOKEN_COOKIE)?.value).toBe('new-access');
    expect(response.cookies.get(SIGN_UP_COOKIE)).toMatchObject({ value: '', maxAge: 0 });
  });

  it.each(['short', 'é'.repeat(40)])('does not use the link up for %j', async (password) => {
    const location = locationOf(await withLink({ password }));

    expect(location).toContain('error=weak-password');
    expect(location).toContain('token_hash=one-time');
    expect(calls).toHaveLength(0);
  });

  it.each([
    ['weak-password', weak('characters')],
    ['leaked-password', weak('pwned')],
    ['unavailable', failure('unexpected_failure', 500)],
  ])('after %s, locks out any earlier password and asks again', async (error, answer) => {
    answers[SET_PASSWORD] = answer;

    const response = await withLink();
    const [, replacement] = callsTo(SET_PASSWORD);

    expect(replacement.body.password.length).toBeGreaterThan(40);
    expect(locationOf(response)).toContain(`/auth/sign-up/confirm?next=%2Fwatchlist%2Finvite%2Fabc&error=${error}`);
    expect(locationOf(response)).not.toContain('token_hash');
    expect(response.cookies.get(ACCESS_TOKEN_COOKIE)).toBeUndefined();
    expect(response.cookies.get(CONFIRMED_COOKIE)).toMatchObject({ httpOnly: true, path: '/auth/sign-up' });
    expect(readConfirmedSignUp(response.cookies)).toEqual({ refreshToken: 'new-refresh', nextPath: NEXT });
  });

  it('continues after the link is used up', async () => {
    const response = await choose({}, confirmedCookie);

    expect(calls.map(({ key }) => key)).toEqual(['POST /auth/v1/token', SET_PASSWORD]);
    expect(calls[0].body).toEqual({ refresh_token: 'waiting' });
    expect(response.cookies.get(ACCESS_TOKEN_COOKIE)?.value).toBe('new-access');
    expect(response.cookies.get(CONFIRMED_COOKIE)).toMatchObject({ value: '', maxAge: 0 });
  });

  it('signs in when an earlier try already stored this password', async () => {
    answers[SET_PASSWORD] = failure('same_password', 422);

    expect((await withLink()).cookies.get(ACCESS_TOKEN_COOKIE)?.value).toBe('new-access');
    expect(callsTo(SET_PASSWORD)).toHaveLength(1);
  });

  it('keeps the link when Supabase cannot be reached', async () => {
    answers[VERIFY] = () => new Response('down', { status: 503 });

    expect(locationOf(await withLink())).toContain('error=unavailable&token_hash=one-time');
  });

  it('explains a used or old link, and signs nobody in', async () => {
    answers[VERIFY] = failure('otp_expired', 403);

    const response = await withLink();

    expect(locationOf(response)).toBe('http://localhost/auth/sign-up/confirm?next=%2Fwatchlist%2Finvite%2Fabc');
    expect(response.cookies.get(ACCESS_TOKEN_COOKIE)).toBeUndefined();
    expect(callsTo(SET_PASSWORD)).toHaveLength(0);
  });

  it('never leads to another site', async () => {
    expect(locationOf(await withLink({ next: '//evil.example.com' }))).toBe('http://localhost/watchlist');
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

  it('shows the address on the check-your-email page', async () => {
    pageCookies.set(SIGN_UP_COOKIE, pendingCookie());

    expect(renderToStaticMarkup(await CheckEmailPage(params({ notice: 'toString' })))).toContain(EMAIL);
  });

  it('asks for a password without using the link up, because mail apps open links', async () => {
    const html = renderToStaticMarkup(await ConfirmPage(params({ next: NEXT, token_hash: 'one-time' })));

    expect(html).toContain('name="token_hash" value="one-time"');
    expect(html).toContain('action="/auth/sign-up/finish"');
    expect(calls).toHaveLength(0);
  });

  it('explains a link without a token', async () => {
    await expect(ConfirmPage(params({ next: NEXT }))).rejects.toMatchObject({
      digest: expect.stringContaining('/sign-in?error=confirm-link-expired'),
    });

    pageCookies.set(SIGN_UP_COOKIE, pendingCookie());
    await expect(ConfirmPage(params({ next: NEXT }))).rejects.toMatchObject({
      digest: expect.stringContaining('/auth/sign-up/check-email?notice=expired'),
    });
  });

  it('sends the check-your-email page back to the start without a sign-up', async () => {
    await expect(CheckEmailPage(params({}))).rejects.toMatchObject({
      digest: expect.stringContaining('/sign-up'),
    });
  });
});

describe('a sign-up that began in the iPhone app', () => {
  const iPhone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 Version/26.1 Mobile/15E148 Safari/604.1';
  const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/26.1 Safari/605.1.15';
  const endOfSignUp = async (query: Record<string, string>) =>
    /name="next" value="([^"]*)"/.exec(renderToStaticMarkup(
      await SignUpPage({ searchParams: Promise.resolve(query) }),
    ))?.[1];
  const signedIn = () => {
    answers['GET /auth/v1/user'] = () => json(newUser);
    pageCookies.set(ACCESS_TOKEN_COOKIE, 'access');
    pageCookies.set(REFRESH_TOKEN_COOKIE, 'refresh');
  };

  it('ends on the page that leads back to the app', async () => {
    userAgent = iPhone;
    expect(await endOfSignUp({})).toBe('/open-app');
  });

  it('leaves sign-ups that began on the website alone', async () => {
    expect(renderToStaticMarkup(await HomePage())).toContain('href="/sign-up?next=%2Fwatchlist"');

    userAgent = iPhone;
    expect(await endOfSignUp({ next: '/watchlist' })).toBe('/watchlist');
    userAgent = mac;
    expect(await endOfSignUp({})).toBe('/watchlist');
  });

  it('offers to open the app only on an iPhone, with nothing about the person in the link', async () => {
    signedIn();
    userAgent = iPhone;

    const html = renderToStaticMarkup(await OpenAppPage());
    const [, scheme, rest] = /href="(com\.[^:"]*):([^"]*)"/.exec(html) ?? [];
    const project = readFileSync('ios/Moviecal.xcodeproj/project.pbxproj', 'utf8');
    const clients = [...project.matchAll(/MOVIECAL_GOOGLE_IOS_CLIENT = "([^"]+)"/g)].map((match) => match[1]);

    expect(new Set(clients)).toEqual(new Set([scheme.replace('com.googleusercontent.apps.', '')]));
    expect(rest).toBe('//open');

    userAgent = mac;
    const onMac = renderToStaticMarkup(await OpenAppPage());

    expect(onMac).toContain('on your iPhone or iPad');
    expect(onMac).not.toContain('com.googleusercontent');
  });

  it('asks someone signed out to sign in first', async () => {
    await expect(OpenAppPage()).rejects.toMatchObject({
      digest: expect.stringContaining('/sign-in?next=%2Fopen-app'),
    });
  });
});

describe('readPendingSignUp', () => {
  it.each(['', 'not json', 'null', '{}', '{"email":""}', '{"email":7}'])('ignores %j', (value) => {
    expect(readPendingSignUp({ get: () => ({ value }) })).toBeNull();
  });
});
