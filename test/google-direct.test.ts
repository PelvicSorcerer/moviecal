import { createHash } from 'node:crypto';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { exchangeGoogleCode, getGoogleClient, redirectToGoogle } from '../src/lib/auth/google';
import { flowCookieName, readFlow } from '../src/lib/auth/social-flow';

const client = { clientId: 'client-id', clientSecret: 'client-secret' };
const request = new Request('https://moviecal.example.com/auth/google');
const hex = (value: string) => createHash('sha256').update(value).digest('hex');

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Google returning straight to the site', () => {
  it('is used only when both settings are present', () => {
    for (const [id, secret] of [['', ''], ['client-id', ''], ['', 'client-secret'], ['client-id', ' ']]) {
      vi.stubEnv('GOOGLE_CLIENT_ID', id);
      vi.stubEnv('GOOGLE_CLIENT_SECRET', secret);
      expect(getGoogleClient()).toBeNull();
    }

    vi.stubEnv('GOOGLE_CLIENT_ID', 'client-id');
    vi.stubEnv('GOOGLE_CLIENT_SECRET', 'client-secret');
    expect(getGoogleClient()).toEqual(client);
  });

  it('builds Google’s address for whichever host was asked, giving it only hashes', () => {
    const response = redirectToGoogle(request, client, { nextPath: '/watchlist' });
    const url = new URL(response.headers.get('location')!);
    const flow = readFlow({ get: () => response.cookies.get(flowCookieName('google')) }, 'google')!;

    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: 'client-id',
      redirect_uri: 'https://moviecal.example.com/auth/google/callback',
      response_type: 'code',
      scope: 'openid email profile',
      prompt: 'select_account',
      state: flow.direct!.state,
      nonce: hex(flow.direct!.nonce),
      code_challenge: createHash('sha256').update(flow.verifier).digest('base64url'),
      code_challenge_method: 'S256',
    });
    expect(url.toString()).not.toContain('client-secret');
    expect(flow).toMatchObject({ connecting: false, direct: { refreshToken: null } });
  });

  it('treats a damaged cookie as no cookie', () => {
    const value = JSON.stringify({ verifier: 'v', nextPath: '/', direct: { state: 'only' } });

    expect(readFlow({ get: () => ({ value }) }, 'google')).toBeNull();
  });

  it('takes only an ID token made for this sign-in, and logs no secret', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const token = (nonce: string) => `h.${Buffer.from(JSON.stringify({ nonce })).toString('base64url')}.s`;
    const input = { code: 'one-time-code', verifier: 'v', nonce: 'raw' };
    const answer = (body: unknown, status = 200) =>
      vi.stubGlobal('fetch', async () => Response.json(body, { status }));

    answer({ id_token: token(hex('raw')), access_token: 'at' });
    expect(await exchangeGoogleCode(request, client, input))
      .toEqual({ idToken: token(hex('raw')), accessToken: 'at' });

    answer({ id_token: token(hex('someone else’s')) });
    expect(await exchangeGoogleCode(request, client, input)).toBeNull();

    answer({ error: 'invalid_grant', error_description: 'one-time-code client-secret' }, 400);
    expect(await exchangeGoogleCode(request, client, input)).toBeNull();

    const logged = JSON.stringify(warn.mock.calls);

    expect(logged).toContain('invalid_grant');
    expect(logged).not.toMatch(/one-time-code|client-secret|h\./);
  });
});
