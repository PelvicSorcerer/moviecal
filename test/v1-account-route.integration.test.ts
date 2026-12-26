import { generateKeyPairSync } from 'node:crypto';

import type { User } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DELETE, GET } from '../src/app/api/v1/account/route';
import { deleteAccount } from '../src/lib/auth/account-deletion';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const EMAIL = 'departing@example.com';
const NEXT_OWNER_EMAIL = 'member@example.com';
const BEARER = 'bearer-secret';
const CODE = 'apple-code-secret';
const REFRESH_TOKEN = 'apple-refresh-secret';
const WEBSITE_TOKEN = 'website-refresh-secret';
const APPLE_USER = '001234.apple.user';
const LISTS = 'GET /rest/v1/watchlists';
const MEMBERS = 'GET /rest/v1/watchlist_memberships';
const MEMBER_ID = '22222222-2222-4222-8222-222222222222';
const NEXT_OWNER = `GET /auth/v1/admin/users/${MEMBER_ID}`;
const WHOAMI = 'GET /auth/v1/user';
const REMOVAL = `DELETE /auth/v1/admin/users/${USER_ID}`;
const EXCHANGE = 'POST /auth/token';
const REVOCATION = 'POST /auth/revoke';

const keyPem = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey
  .export({ format: 'pem', type: 'pkcs8' }).toString();
const keyBody = keyPem.split('\n')[1];

const json = (body: unknown, status = 200) => Response.json(body, { status });
const idToken = (sub: unknown) =>
  `header.${Buffer.from(JSON.stringify({ sub })).toString('base64url')}.id-token-secret`;
const appleTokens = (sub: unknown = APPLE_USER) =>
  json({ access_token: 'access-secret', refresh_token: REFRESH_TOKEN, id_token: idToken(sub) });
const identity = (provider: string, sub: string) => ({ id: sub, provider, identity_data: { sub } });

let user: { id: string; aud: string; email: string; identities: unknown[] };
let answers: Record<string, (init: RequestInit, url: URL) => Response>;
let calls: { key: string; url: URL; body: string }[];
let logs: unknown[][];

const callKeys = () => calls.map(({ key }) => key).filter((key) => key !== WHOAMI);
const formOf = (key: string) =>
  Object.fromEntries(new URLSearchParams(calls.find((call) => call.key === key)?.body));

beforeEach(() => {
  calls = [];
  logs = [];
  user = {
    id: USER_ID,
    aud: 'authenticated',
    email: EMAIL,
    identities: [identity('email', USER_ID), identity('apple', APPLE_USER)],
  };
  answers = {
    [REMOVAL]: () => json({}),
    [EXCHANGE]: () => appleTokens(),
    [REVOCATION]: () => new Response(null, { status: 200 }),
  };

  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.example.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon-key');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-key');
  vi.stubEnv('APPLE_SIGN_IN_PRIVATE_KEY', keyPem);

  for (const level of ['error', 'warn', 'info', 'log'] as const) {
    vi.spyOn(console, level).mockImplementation((...parts) => void logs.push(parts));
  }

  vi.stubGlobal('fetch', async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(input);
    const key = `${init.method ?? 'GET'} ${url.pathname}`;

    calls.push({ key, url, body: String(init.body ?? '') });

    if (key === WHOAMI) {
      return new Headers(init.headers).get('authorization') === `Bearer ${BEARER}`
        ? json(user)
        : json({ code: 'bad_jwt', message: 'no' }, 403);
    }

    if (!answers[key]) {
      throw new Error(`Unexpected request: ${key}`);
    }

    return answers[key](init, url);
  });
});

afterEach(() => {
  // Whatever happened in a test, none of these may reach the logs.
  const logged = logs.flat()
    .map((part) => (part instanceof Error ? `${part.stack} ${JSON.stringify(part)}` : JSON.stringify(part)))
    .join('\n');

  for (const secret of [BEARER, 'secret', EMAIL, NEXT_OWNER_EMAIL, keyBody, 'eyJ']) {
    expect(logged).not.toContain(secret);
  }

  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function request(method: string, { body, headers = { authorization: `Bearer ${BEARER}` } }: {
  body?: string;
  headers?: Record<string, string>;
} = {}) {
  return new Request('http://localhost/api/v1/account', { method, headers, body });
}

async function remove(body: unknown = { appleAuthorizationCode: CODE }) {
  const response = await DELETE(
    request('DELETE', { body: body === undefined ? undefined : JSON.stringify(body) }),
  );

  return { status: response.status, body: await response.json() };
}

describe('without a valid bearer token', () => {
  it.each([
    ['nothing', {}],
    ['only cookies', { cookie: `moviecal-access-token=${BEARER}; moviecal-refresh-token=x` }],
    ['an unknown token', { authorization: 'Bearer unknown' }],
  ])('refuses both methods with %s', async (_, headers: Record<string, string>) => {
    const body = JSON.stringify({ appleAuthorizationCode: CODE });

    expect((await GET(request('GET', { headers }))).status).toBe(401);
    expect((await DELETE(request('DELETE', { headers, body }))).status).toBe(401);
    expect(callKeys()).toEqual([]);
  });
});

describe('GET /api/v1/account', () => {
  const members = (ids: string[], total: number) => Response.json(
    ids.map((user_id) => ({ user_id })),
    { headers: { 'content-range': `${ids.length ? '0-0' : '*'}/${total}` } },
  );

  beforeEach(() => {
    answers[LISTS] = () => json([{ id: 'list-1', name: 'Family' }]);
    answers[MEMBERS] = () => members([MEMBER_ID], 2);
    answers[NEXT_OWNER] = () => json({ id: MEMBER_ID, email: NEXT_OWNER_EMAIL });
  });

  it('returns the email, whether Apple is connected, and who gets each shared list', async () => {
    answers[LISTS] = () => json([
      { id: 'list-1', name: 'Family' },
      { id: 'list-2', name: 'Just me' },
    ]);
    answers[MEMBERS] = (_, url) => (url.searchParams.get('watchlist_id') === 'eq.list-1'
      ? members([MEMBER_ID], 2)
      : members([], 0));

    const response = await GET(request('GET'));

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(await response.json()).toEqual({
      email: EMAIL,
      usesApple: true,
      ownedSharedLists: [
        { id: 'list-1', name: 'Family', otherMemberCount: 2, nextOwnerEmail: NEXT_OWNER_EMAIL },
        { id: 'list-2', name: 'Just me', otherMemberCount: 0, nextOwnerEmail: null },
      ],
    });

    const listQuery = calls.find(({ key }) => key === LISTS)!.url.searchParams;
    const memberQuery = calls.find(({ key }) => key === MEMBERS)!.url.searchParams;

    expect(listQuery.get('owner_user_id')).toBe(`eq.${USER_ID}`);
    expect(listQuery.get('kind')).toBe('eq.shared');
    expect(memberQuery.get('user_id')).toBe(`neq.${USER_ID}`);
    expect(memberQuery.get('accepted_at')).toBe('not.is.null');
    expect(memberQuery.get('order')).toBe('accepted_at.asc,id.asc');
  });

  it.each<[string, () => Response]>([
    ['the lookup fails', () => json({ message: 'down' }, 500)],
    ['there is no such user', () => json({ message: 'User not found' }, 404)],
    ['the member has no email', () => json({ id: MEMBER_ID, email: '' })],
  ])('fails rather than hide the next owner when %s', async (_, answer) => {
    answers[NEXT_OWNER] = answer;

    expect((await GET(request('GET'))).status).toBe(500);
  });

  it('says when Apple is not connected', async () => {
    user.identities = [identity('google', 'google-user')];
    answers[LISTS] = () => json([]);

    expect(await (await GET(request('GET'))).json()).toEqual({
      email: EMAIL,
      usesApple: false,
      ownedSharedLists: [],
    });
  });

  it.each([LISTS, MEMBERS])('fails when it cannot read %s', async (key) => {
    answers[key] = () => json({ message: 'down' }, 400);

    expect((await GET(request('GET'))).status).toBe(500);
  });
});

describe('DELETE /api/v1/account', () => {
  it('checks the code, deletes the caller, then revokes the token', async () => {
    expect(await remove()).toEqual({ status: 200, body: { appleAccess: 'revoked' } });
    expect(callKeys()).toEqual([EXCHANGE, REMOVAL, REVOCATION]);
    expect(formOf(EXCHANGE)).toEqual({
      client_id: 'com.pelvicsorcerer.moviecal',
      client_secret: expect.stringMatching(/^[\w-]+\.[\w-]+\.[\w-]+$/),
      grant_type: 'authorization_code',
      code: CODE,
    });
    expect(formOf(REVOCATION)).toEqual({
      client_id: 'com.pelvicsorcerer.moviecal',
      client_secret: expect.any(String),
      token: REFRESH_TOKEN,
      token_type_hint: 'refresh_token',
    });
    expect(calls.filter(({ key }) => key.startsWith('POST')).map(({ url }) => url.origin))
      .toEqual(['https://appleid.apple.com', 'https://appleid.apple.com']);
  });

  it('never takes the account to delete from the request', async () => {
    const result = await remove({ appleAuthorizationCode: CODE, id: 'someone', userId: 'someone' });

    expect(result.status).toBe(200);
    expect(callKeys().filter((key) => key.startsWith('DELETE'))).toEqual([REMOVAL]);
  });

  it.each([undefined, null, {}, { appleAuthorizationCode: null }, { appleAuthorizationCode: '' }])(
    'deletes without a code (%j) and leaves Apple to the person',
    async (body) => {
      const response = await DELETE(
        request('DELETE', { body: body === undefined ? undefined : JSON.stringify(body) }),
      );

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ appleAccess: 'manual' });
      expect(callKeys()).toEqual([REMOVAL]);
    },
  );

  it.each(['', 'not-a-key'])('deletes without a usable key (%j)', async (value) => {
    vi.stubEnv('APPLE_SIGN_IN_PRIVATE_KEY', value);

    expect(await remove()).toEqual({ status: 200, body: { appleAccess: 'manual' } });
    expect(callKeys()).toEqual([REMOVAL]);
  });

  it('does not involve Apple for an account without it', async () => {
    user.identities = [identity('email', USER_ID)];

    expect(await remove()).toEqual({ status: 200, body: { appleAccess: 'none' } });
    expect(callKeys()).toEqual([REMOVAL]);
  });

  const fail = (message: string) => () => {
    throw new TypeError(`fetch failed for ${message}`);
  };

  it.each<[string, () => Response]>([
    ['refuses the code', () => json({ error: 'invalid_grant', error_description: CODE }, 400)],
    ['is down', () => new Response(`<html>${CODE}</html>`, { status: 503 })],
    ['cannot be reached', fail(CODE)],
    ['sends something that is not JSON', () => new Response(REFRESH_TOKEN)],
    ['sends null', () => json(null)],
    ['sends no ID token', () => json({ refresh_token: REFRESH_TOKEN })],
    ['sends an unreadable ID token', () => json({ refresh_token: REFRESH_TOKEN, id_token: 'secret' })],
    ['does not say who it is', () => appleTokens(null)],
    ['sends no refresh token', () => json({ id_token: idToken(APPLE_USER) })],
  ])('still deletes when Apple %s', async (_, answer) => {
    answers[EXCHANGE] = answer;

    expect(await remove()).toEqual({ status: 200, body: { appleAccess: 'manual' } });
    expect(callKeys()).toEqual([EXCHANGE, REMOVAL]);
    expect(logs).toHaveLength(1);
  });

  it.each<[string, () => Response]>([
    ['refuses', () => json({ error: 'invalid_client' }, 400)],
    ['cannot be reached', fail(REFRESH_TOKEN)],
  ])('says so when revoking fails because Apple %s', async (_, answer) => {
    answers[REVOCATION] = answer;

    expect(await remove()).toEqual({ status: 200, body: { appleAccess: 'manual' } });
    expect(callKeys()).toEqual([EXCHANGE, REMOVAL, REVOCATION]);
    expect(logs).toHaveLength(1);
  });

  it('deletes nothing for a code from a different Apple account', async () => {
    answers[EXCHANGE] = () => appleTokens('009999.someone.else');

    expect(await remove()).toEqual({
      status: 409,
      body: { error: 'That Apple Account is not connected to this moviecal account.' },
    });
    expect(callKeys()).toEqual([EXCHANGE]);
  });

  it('revokes nothing when deleting fails', async () => {
    answers[REMOVAL] = () => json({ message: 'Database error deleting user' }, 500);

    expect(await remove()).toEqual({ status: 500, body: { error: 'Internal server error.' } });
    expect(callKeys()).toEqual([EXCHANGE, REMOVAL]);
  });

  it.each(['{', '{"appleAuthorizationCode":5}'])('deletes nothing for a bad body (%s)', async (body) => {
    expect((await DELETE(request('DELETE', { body }))).status).toBe(400);
    expect(callKeys()).toEqual([]);
  });
});

describe('deleteAccount with a refresh token issued to the website', () => {
  const removeFromWebsite = () =>
    deleteAccount(user as unknown as User, { websiteRefreshToken: WEBSITE_TOKEN });

  it("checks whose it is, then revokes it as the website's client", async () => {
    // Apple does not repeat the refresh token here.
    answers[EXCHANGE] = () => json({ access_token: 'access-secret', id_token: idToken(APPLE_USER) });

    expect(await removeFromWebsite()).toEqual({ deleted: true, appleAccess: 'revoked' });
    expect(callKeys()).toEqual([EXCHANGE, REMOVAL, REVOCATION]);
    expect(formOf(EXCHANGE)).toMatchObject({
      client_id: 'com.pelvicsorcerer.moviecal.web',
      grant_type: 'refresh_token',
      refresh_token: WEBSITE_TOKEN,
    });
    expect(formOf(REVOCATION)).toMatchObject({
      client_id: 'com.pelvicsorcerer.moviecal.web',
      token: WEBSITE_TOKEN,
    });
  });

  it('deletes nothing when it belongs to a different Apple account', async () => {
    answers[EXCHANGE] = () => json({ id_token: idToken('009999.someone.else') });

    expect(await removeFromWebsite()).toEqual({ deleted: false, reason: 'different-apple-account' });
    expect(callKeys()).toEqual([EXCHANGE]);
  });
});
