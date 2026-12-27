/**
 * MOV-661: every answer of /api/v1/push-device, down to the requests it makes.
 *
 * Lane: integration (npm run lane:integration)
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DELETE, PUT } from '../src/app/api/v1/push-device/route';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const BEARER = 'bearer-secret';
const PHONE = 'ab12'.repeat(16);
const REGISTER = '/rest/v1/rpc/register_push_device';
const FORGET = '/rest/v1/rpc/forget_push_device';

let answer: () => Response;
let calls: { authorization: string | null; body: string; method: string; url: string }[];
let logs: unknown[][];

beforeEach(() => {
  answer = () => new Response(null, { status: 204 });
  calls = [];
  logs = [];
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.example.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon-key');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-key');
  for (const level of ['error', 'warn', 'info', 'log'] as const) {
    vi.spyOn(console, level).mockImplementation((...parts) => void logs.push(parts));
  }
  vi.stubGlobal('fetch', async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(input);
    const authorization = new Headers(init.headers).get('authorization');

    if (url.pathname === '/auth/v1/user') {
      return authorization === `Bearer ${BEARER}`
        ? Response.json({ aud: 'authenticated', email: 'ana@example.com', id: USER_ID })
        : Response.json({ code: 'bad_jwt', message: 'no' }, { status: 403 });
    }

    calls.push({
      authorization, body: String(init.body ?? ''), method: init.method ?? 'GET', url: url.href,
    });
    return answer();
  });
});

afterEach(() => {
  // Whatever happened in a test, a device token is in no address and no log.
  const logged = logs.flat()
    .map((part) => (part instanceof Error ? `${part.stack} ${JSON.stringify(part)}` : JSON.stringify(part)))
    .join('\n');
  for (const secret of [PHONE, BEARER]) {
    expect(logged.toLowerCase()).not.toContain(secret);
    for (const { url } of calls) expect(url.toLowerCase()).not.toContain(secret);
  }
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function send(
  handler: typeof PUT,
  body: unknown = { token: PHONE },
  headers: Record<string, string> = { authorization: `Bearer ${BEARER}` },
) {
  const response = await handler(new Request('https://moviecal.test/api/v1/push-device', {
    body: typeof body === 'string' ? body : JSON.stringify(body),
    headers,
    method: handler === PUT ? 'PUT' : 'DELETE',
  }));
  const text = await response.text();

  return { body: text ? JSON.parse(text) : null, status: response.status };
}

describe.each([['PUT', PUT, REGISTER], ['DELETE', DELETE, FORGET]] as const)(
  '%s /api/v1/push-device',
  (_method, handler, path) => {
    it('acts on the caller, on the server alone, and answers with nothing', async () => {
      expect(await send(handler, { token: PHONE.toUpperCase(), userId: 'someone-else' }))
        .toEqual({ body: null, status: 204 });
      expect(calls).toHaveLength(1);
      expect(calls[0]).toMatchObject({
        authorization: 'Bearer service-key', method: 'POST', url: `https://project.example.co${path}`,
      });
      expect(JSON.parse(calls[0].body)).toEqual({ device_token: PHONE, target_user_id: USER_ID });
    });

    it.each([
      ['no token', {}],
      ['a token that is not text', { token: 1234 }],
      ['an empty token', { token: '' }],
      ['a token that is not hexadecimal', { token: `${PHONE}xy` }],
      ['a token with spaces around it', { token: ` ${PHONE}\n` }],
      ['a token that is far too long', { token: 'a'.repeat(513) }],
      ['a body that is not an object', '"text"'],
      ['a body that is not JSON', '{'],
    ])('refuses %s', async (_name, body) => {
      expect(await send(handler, body)).toEqual({
        body: { error: '"token" must be the device token from Apple, in hexadecimal.' }, status: 400,
      });
      expect(calls).toEqual([]);
    });

    it('takes a token longer than today\'s', async () => {
      expect((await send(handler, { token: 'a'.repeat(512) })).status).toBe(204);
    });

    it.each([
      ['nobody', {}],
      ['a wrong bearer token', { authorization: 'Bearer wrong' }],
      ['a cookie', { cookie: `moviecal-access-token=${BEARER}` }],
    ])('turns away %s', async (_name, headers) => {
      expect(await send(handler, undefined, headers))
        .toEqual({ body: { error: 'Unauthorized.' }, status: 401 });
      expect(calls).toEqual([]);
    });

    it('says nothing about a failure, and logs only its code', async () => {
      answer = () => Response.json(
        { code: 'XX000', details: `Failing row contains (${PHONE})`, hint: null, message: PHONE },
        { status: 500 },
      );
      expect(await send(handler)).toEqual({ body: { error: 'Internal server error.' }, status: 500 });
      expect(String(logs[0][1])).toContain('XX000');
    });
  },
);

it('turns away an account that was deleted while its phone registered', async () => {
  answer = () => Response.json(
    { code: '23503', details: null, hint: null, message: 'no such user' }, { status: 409 },
  );
  expect(await send(PUT)).toEqual({ body: { error: 'Unauthorized.' }, status: 401 });
  expect(logs).toEqual([]);
});
