import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DELETE, GET, POST } from '../src/app/api/v1/new-account/route';

const NEW_USER_ID = '11111111-1111-4111-8111-111111111111';
const EXISTING_USER_ID = '22222222-2222-4222-8222-222222222222';
const REMOVAL = `DELETE /auth/v1/admin/users/${NEW_USER_ID}`;
const ENSURE = 'POST /rest/v1/rpc/ensure_personal_watchlist_for_user';

const json = (body: unknown, status = 200) => Response.json(body, { status });
const user = (id: string, providers: string[]) => ({
  id,
  aud: 'authenticated',
  app_metadata: { provider: providers[0], providers },
  identities: providers.map((provider) => ({ provider })),
});

let users: Record<string, unknown>;
let answers: Record<string, () => Response>;
let calls: { key: string; body: unknown }[];

const callsTo = (key: string) => calls.filter((call) => call.key === key);
const deletions = () => calls.filter(({ key }) => key.startsWith('DELETE '));

beforeEach(() => {
  calls = [];
  users = {
    'new-token': user(NEW_USER_ID, ['apple']),
    'existing-token': user(EXISTING_USER_ID, ['email']),
  };
  answers = {
    'GET /rest/v1/watchlists': () => json([]),
    'GET /rest/v1/watchlist_memberships': () => json([]),
    [ENSURE]: () => json('watchlist-1'),
    [REMOVAL]: () => json({}),
  };

  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.example.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon-key');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-key');
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('fetch', async (input: string | URL, init: RequestInit = {}) => {
    const key = `${init.method ?? 'GET'} ${new URL(input).pathname}`;

    calls.push({ key, body: init.body ? JSON.parse(String(init.body)) : null });

    if (key === 'GET /auth/v1/user') {
      const token = new Headers(init.headers).get('authorization')?.replace('Bearer ', '') ?? '';

      return users[token] ? json(users[token]) : json({ code: 'bad_jwt', message: 'no' }, 403);
    }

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

function request(method: string, token?: string, body?: unknown) {
  return new Request('http://localhost/api/v1/new-account', {
    method,
    headers: token ? { authorization: `Bearer ${token}` } : {},
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const discard = (body: unknown = { newAccountToken: 'new-token' }, token = 'existing-token') =>
  DELETE(request('DELETE', token, body));

describe('without a valid bearer token', () => {
  it.each([undefined, 'unknown-token'])('refuses everything (%s)', async (token) => {
    const responses = [
      await GET(request('GET', token)),
      await POST(request('POST', token)),
      await DELETE(request('DELETE', token, { newAccountToken: 'new-token' })),
    ];

    expect(responses.map(({ status }) => status)).toEqual([401, 401, 401]);
    expect(calls.every(({ key }) => key === 'GET /auth/v1/user')).toBe(true);
  });
});

describe('GET /api/v1/new-account', () => {
  it('says an Apple account without a watchlist is new', async () => {
    const response = await GET(request('GET', 'new-token'));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ isNew: true });
  });

  it.each(['watchlists', 'watchlist_memberships'])('says one with %s is not', async (table) => {
    answers[`GET /rest/v1/${table}`] = () => json([{ id: 'row-1' }]);

    expect(await (await GET(request('GET', 'new-token'))).json()).toEqual({ isNew: false });
  });

  it('says one that also has a password is not', async () => {
    users['new-token'] = user(NEW_USER_ID, ['email', 'apple']);

    expect(await (await GET(request('GET', 'new-token'))).json()).toEqual({ isNew: false });
  });

  it('fails when it cannot tell', async () => {
    answers['GET /rest/v1/watchlists'] = () => json({ message: 'down' }, 400);

    expect((await GET(request('GET', 'new-token'))).status).toBe(500);
  });
});

describe('POST /api/v1/new-account', () => {
  it("keeps the caller's account by creating its watchlist", async () => {
    const response = await POST(request('POST', 'new-token'));

    expect(response.status).toBe(204);
    expect(callsTo(ENSURE)[0].body).toEqual({ target_user_id: NEW_USER_ID });
  });

  it('reports a failure', async () => {
    answers[ENSURE] = () => json({ message: 'down' }, 400);

    expect((await POST(request('POST', 'new-token'))).status).toBe(500);
  });
});

describe('DELETE /api/v1/new-account', () => {
  it('removes the unused account and nothing else', async () => {
    expect((await discard()).status).toBe(204);
    expect(deletions().map(({ key }) => key)).toEqual([REMOVAL]);
  });

  it.each([null, {}, { newAccountToken: '' }, { newAccountToken: 7 }])(
    'refuses the body %j',
    async (body) => {
      expect((await discard(body)).status).toBe(400);
      expect(deletions()).toHaveLength(0);
    },
  );

  it.each([
    ['owns a watchlist', () => { answers['GET /rest/v1/watchlists'] = () => json([{ id: 'w' }]); }, 409],
    [
      'belongs to a watchlist',
      () => { answers['GET /rest/v1/watchlist_memberships'] = () => json([{ id: 'm' }]); },
      409,
    ],
    [
      'has another way to sign in',
      () => { users['new-token'] = user(NEW_USER_ID, ['apple', 'email']); },
      409,
    ],
    ['is the caller', () => { users['existing-token'] = users['new-token']; }, 409],
    [
      'cannot be checked',
      () => { answers['GET /rest/v1/watchlists'] = () => json({ message: 'down' }, 400); },
      500,
    ],
    ['has an expired sign-in', () => { delete users['new-token']; }, 410],
  ])('never removes an account that %s', async (_name, arrange, status) => {
    arrange();

    expect((await discard()).status).toBe(status);
    expect(deletions()).toHaveLength(0);
  });

  it('reports a failed removal', async () => {
    answers[REMOVAL] = () => json({ message: 'down' }, 500);

    expect((await discard()).status).toBe(500);
  });
});
