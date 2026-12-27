import { NextRequest } from 'next/server';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import CheckEmailPage from '../src/app/auth/reset-password/check-email/page';
import ConfirmPage from '../src/app/auth/reset-password/confirm/page';
import { POST as finish } from '../src/app/auth/reset-password/finish/route';
import { POST as resend } from '../src/app/auth/reset-password/resend/route';
import { POST as ask } from '../src/app/auth/reset-password/route';
import ForgotPasswordPage from '../src/app/forgot-password/page';
import SignInPage from '../src/app/sign-in/page';
import { ACCESS_TOKEN_COOKIE } from '../src/lib/auth/cookies';
import {
  readConfirmedReset,
  readPendingReset,
  RESET_CONFIRMED_COOKIE,
  RESET_COOKIE,
} from '../src/lib/auth/password-reset';

const pageCookies = new Map<string, string>();

vi.mock('next/headers', () => ({
  headers: async () => new Headers(),
  cookies: async () => ({
    get: (name: string) => (pageCookies.has(name) ? { value: pageCookies.get(name) } : undefined),
  }),
}));

const EMAIL = 'someone@example.com';
const NEXT = '/watchlist/invite/abc';
const RECOVER = 'POST /auth/v1/recover';
const SET_PASSWORD = 'PUT /auth/v1/user';
const VERIFY = 'POST /auth/v1/verify';
const user = { id: '11111111-1111-4111-8111-111111111111', aud: 'authenticated', email: EMAIL };
const session = {
  access_token: 'new-access', refresh_token: 'new-refresh', token_type: 'bearer', expires_in: 3600, user,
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
    'GET /auth/v1/settings': () => json({ disable_signup: true, external: { email: true } }),
    [RECOVER]: () => json({}),
    [SET_PASSWORD]: () => json(user),
    [VERIFY]: () => json(session),
    'POST /auth/v1/token': () => json({ ...session, refresh_token: 'newer-refresh' }),
  };

  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.example.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon-key');
  vi.stubEnv('PASSWORD_RESET_EMAILS', 'on');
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

const pendingCookie = (overrides = {}) =>
  JSON.stringify({ email: EMAIL, nextPath: NEXT, sentAt: 0, ...overrides });

function request(path: string, fields: Record<string, string>, cookie = '', name = RESET_COOKIE) {
  return new NextRequest(`http://localhost${path}`, {
    method: 'POST',
    headers: cookie ? { cookie: `${name}=${encodeURIComponent(cookie)}` } : {},
    body: new URLSearchParams(fields),
  });
}

const submit = (fields: Record<string, string> = {}) =>
  ask(request('/auth/reset-password', { email: EMAIL, next: NEXT, ...fields }));
const locationOf = (response: Response) => response.headers.get('location');

describe('asking for a reset link', () => {
  it('sends the link to this site and signs nobody in', async () => {
    const response = await submit();
    const [call] = callsTo(RECOVER);

    expect(response.status).toBe(303);
    expect(locationOf(response)).toBe('http://localhost/auth/reset-password/check-email');
    expect(call.body).toMatchObject({ email: EMAIL });
    // The email template adds the token with "&", so there must be a query.
    expect(call.url.searchParams.get('redirect_to'))
      .toBe('http://localhost/auth/reset-password/confirm?next=%2Fwatchlist%2Finvite%2Fabc');
    expect(response.cookies.get(ACCESS_TOKEN_COOKIE)).toBeUndefined();
    expect(response.cookies.get(RESET_COOKIE)).toMatchObject({
      httpOnly: true, sameSite: 'lax', path: '/auth/reset-password',
    });
    expect(readPendingReset(response.cookies)).toMatchObject({ email: EMAIL, nextPath: NEXT });
  });

  // Supabase sends nothing to an unknown address and answers the same, so only
  // errors can give an account away.
  it.each(['over_email_send_rate_limit', 'unexpected_failure', 'email_address_not_authorized'])(
    'does not show %s, which only an address with an account can get',
    async (code) => {
      answers[RECOVER] = failure(code, code === 'unexpected_failure' ? 500 : 429);

      expect(locationOf(await submit())).toBe('http://localhost/auth/reset-password/check-email');
    },
  );

  it.each([
    ['invalid-email', failure('email_address_invalid')],
    ['invalid-email', failure('validation_failed')],
    ['too-many-tries', failure('over_request_rate_limit', 429)],
    ['unavailable', () => new Response('down', { status: 503 })],
  ])('explains %s', async (error, answer) => {
    answers[RECOVER] = answer;

    expect(locationOf(await submit()))
      .toBe(`http://localhost/forgot-password?error=${error}&next=%2Fwatchlist%2Finvite%2Fabc`);
  });

  it('stops at an empty address without asking Supabase', async () => {
    expect(locationOf(await submit({ email: '  ' }))).toContain('/forgot-password?error=invalid-email');
    expect(calls).toHaveLength(0);
  });

  it('never carries next to another site', async () => {
    const response = await submit({ next: '//evil.example.com' });

    expect(readPendingReset(response.cookies)?.nextPath).toBe('/watchlist');
  });
});

describe('sending the email again', () => {
  const again = (cookie: string) => resend(request('/auth/reset-password/resend', {}, cookie));

  it('sends to the address this browser asked about, once a minute', async () => {
    const response = await again(pendingCookie());

    expect(callsTo(RECOVER)[0].body).toMatchObject({ email: EMAIL });
    expect(locationOf(response)).toContain('check-email?notice=sent');
    expect(readPendingReset(response.cookies)?.sentAt).toBeGreaterThan(0);

    calls = [];
    expect(locationOf(await again(pendingCookie({ sentAt: Date.now() - 1000 }))))
      .toContain('check-email?notice=wait');
    expect(calls).toHaveLength(0);
  });

  it('answers the same when nothing was sent', async () => {
    answers[RECOVER] = failure('over_email_send_rate_limit', 429);

    expect(locationOf(await again(pendingCookie()))).toContain('check-email?notice=sent');
  });

  it('goes back to the start without a request to continue', async () => {
    expect(locationOf(await again(''))).toBe('http://localhost/forgot-password');
    expect(calls).toHaveLength(0);
  });
});

describe('choosing a new password', () => {
  const PASSWORD = 'long enough';
  const choose = (fields: Record<string, string> = {}, confirmed = '') =>
    finish(request('/auth/reset-password/finish', {
      password: PASSWORD, next: NEXT, ...fields,
    }, confirmed, RESET_CONFIRMED_COOKIE));
  const withLink = (fields = {}) => choose({ token_hash: 'one-time', ...fields });

  it('uses the recovery token, saves the password, then signs in', async () => {
    const response = await withLink();

    expect(calls.map(({ key }) => key)).toEqual([VERIFY, SET_PASSWORD]);
    expect(calls[0].body).toMatchObject({ type: 'recovery', token_hash: 'one-time' });
    expect(calls[1]).toMatchObject({ authorization: 'Bearer new-access', body: { password: PASSWORD } });
    expect(locationOf(response)).toBe(`http://localhost${NEXT}`);
    expect(response.cookies.get(ACCESS_TOKEN_COOKIE)?.value).toBe('new-access');
    expect(response.cookies.get(RESET_COOKIE)).toMatchObject({ value: '', maxAge: 0 });
  });

  it('does not use the link up for a password that is too short', async () => {
    const location = locationOf(await withLink({ password: 'short' }));

    expect(location).toContain('error=weak-password&token_hash=one-time');
    expect(calls).toHaveLength(0);
  });

  it('keeps the session apart while a refused password is chosen again', async () => {
    answers[SET_PASSWORD] = failure('weak_password', 422, { weak_password: { reasons: ['pwned'] } });

    const response = await withLink();

    expect(locationOf(response)).toContain('error=leaked-password');
    expect(response.cookies.get(ACCESS_TOKEN_COOKIE)).toBeUndefined();
    expect(response.cookies.get(RESET_CONFIRMED_COOKIE))
      .toMatchObject({ httpOnly: true, path: '/auth/reset-password' });
    expect(readConfirmedReset(response.cookies)).toEqual({ refreshToken: 'new-refresh', nextPath: NEXT });
  });

  it('continues after the link is used up', async () => {
    const response = await choose({}, JSON.stringify({ refreshToken: 'waiting', nextPath: NEXT }));

    expect(calls.map(({ key }) => key)).toEqual(['POST /auth/v1/token', SET_PASSWORD]);
    expect(response.cookies.get(ACCESS_TOKEN_COOKIE)?.value).toBe('new-access');
    expect(response.cookies.get(RESET_CONFIRMED_COOKIE)).toMatchObject({ value: '', maxAge: 0 });
  });

  it('changes nothing with a used or old link', async () => {
    answers[VERIFY] = failure('otp_expired', 403);

    const response = await withLink();

    expect(locationOf(response))
      .toBe('http://localhost/auth/reset-password/confirm?next=%2Fwatchlist%2Finvite%2Fabc');
    expect(response.cookies.get(ACCESS_TOKEN_COOKIE)).toBeUndefined();
    expect(callsTo(SET_PASSWORD)).toHaveLength(0);
  });

  it('keeps the link when Supabase cannot be reached', async () => {
    answers[VERIFY] = () => new Response('down', { status: 503 });

    expect(locationOf(await withLink())).toContain('error=unavailable&token_hash=one-time');
  });
});

describe('the pages', () => {
  const params = (values: Record<string, string>) => ({ searchParams: Promise.resolve(values) });
  const redirectsTo = (path: string) => ({ digest: expect.stringContaining(path) });

  it('links from sign-in', async () => {
    expect(renderToStaticMarkup(await SignInPage(params({ next: NEXT }))))
      .toContain('href="/forgot-password?next=%2Fwatchlist%2Finvite%2Fabc"');
  });

  // Until the Supabase email is changed, its link would not work.
  it('offers nothing while reset emails are not set up', async () => {
    vi.stubEnv('PASSWORD_RESET_EMAILS', '');

    expect(renderToStaticMarkup(await SignInPage(params({})))).not.toContain('forgot-password');
    await expect(ForgotPasswordPage(params({}))).rejects.toMatchObject(redirectsTo('/sign-in'));
    expect(locationOf(await submit())).toContain('/sign-in');
    expect(locationOf(await resend(request('/auth/reset-password/resend', {}, pendingCookie()))))
      .toBe('http://localhost/forgot-password');
    expect(callsTo(RECOVER)).toHaveLength(0);
  });

  it('says only that a link was sent if there is an account', async () => {
    pageCookies.set(RESET_COOKIE, pendingCookie());

    const html = renderToStaticMarkup(await CheckEmailPage(params({ notice: 'toString' })));

    expect(html).toContain('If there is a moviecal account for');
    expect(html).toContain(EMAIL);
  });

  it('asks for the password without using the link up', async () => {
    const html = renderToStaticMarkup(await ConfirmPage(params({ next: NEXT, token_hash: 'one-time' })));

    expect(html).toContain('name="token_hash" value="one-time"');
    expect(calls).toHaveLength(0);
  });

  it('offers a new link when there is no token', async () => {
    await expect(ConfirmPage(params({ next: NEXT }))).rejects
      .toMatchObject(redirectsTo('/forgot-password?notice=expired'));

    pageCookies.set(RESET_COOKIE, pendingCookie());
    await expect(ConfirmPage(params({ next: NEXT }))).rejects
      .toMatchObject(redirectsTo('/auth/reset-password/check-email?notice=expired'));
  });
});
