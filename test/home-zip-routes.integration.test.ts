/**
 * MOV-763: every answer of the home ZIP and nearest ZIP routes, for the app and the
 * website, down to the requests they make.
 *
 * Lane: integration (npm run lane:integration)
 */
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ after: vi.fn<(work: () => Promise<void>) => void>(), check: vi.fn() }));

vi.mock('next/server', async (load) => ({ ...await load<object>(), after: mocks.after }));
vi.mock('../src/lib/showtimes/check-areas', () => ({ checkAreasNearNewHome: mocks.check }));

import * as webHomeZip from '../src/app/api/home-zip/route';
import * as webNearestZip from '../src/app/api/nearest-zip/route';
import * as appHomeZip from '../src/app/api/v1/home-zip/route';
import * as appNearestZip from '../src/app/api/v1/nearest-zip/route';

const ANA = '11111111-1111-4111-8111-111111111111';
const BEN = '22222222-2222-4222-8222-222222222222';
const TOKEN = 'ana-token';
const BEARER = { authorization: `Bearer ${TOKEN}` };
const COOKIES = { cookie: `moviecal-access-token=${TOKEN}; moviecal-refresh-token=ana-refresh` };
const LOCATION = { latitude: 36.3712, longitude: -94.2134 };

type Handler = (request: NextRequest) => Promise<Response>;

let answer: (method: string) => Response;
let calls: { authorization: string | null; body: string; method: string; url: string }[];
let logs: unknown[][];

beforeEach(() => {
  answer = (method) => (method === 'GET' ? Response.json([]) : new Response(null, { status: 204 }));
  calls = [];
  logs = [];
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.example.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon-key');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-key');
  vi.stubEnv('API_CINEMA_KEY', 'api-cinema-key-for-tests');
  vi.stubEnv('VERCEL_ENV', 'production');
  mocks.after.mockReset();
  mocks.check.mockReset().mockResolvedValue(undefined);
  for (const level of ['error', 'warn', 'info', 'log', 'debug'] as const) {
    vi.spyOn(console, level).mockImplementation((...parts) => void logs.push(parts));
  }
  vi.stubGlobal('fetch', async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(input);
    const method = init.method ?? 'GET';
    const authorization = new Headers(init.headers).get('authorization');

    if (url.pathname.startsWith('/auth/v1/')) {
      return url.pathname === '/auth/v1/user' && authorization === `Bearer ${TOKEN}`
        ? Response.json({ aud: 'authenticated', email: 'ana@example.com', id: ANA })
        : Response.json({ code: 'bad_jwt', message: 'no' }, { status: 403 });
    }

    calls.push({ authorization, body: String(init.body ?? ''), method, url: url.href });
    return answer(method);
  });
});

afterEach(() => {
  // Whatever happened in a test, no log has a ZIP code, a location or a token, and
  // no address has a location or the ZIP code being saved.
  const logged = logs.flat()
    .map((part) => (part instanceof Error ? `${part.stack} ${JSON.stringify(part)}` : JSON.stringify(part)))
    .join('\n');
  for (const secret of ['72712', '99999', '36.37', '94.21', TOKEN]) {
    expect(logged).not.toContain(secret);
    for (const { url } of calls) expect(url).not.toContain(secret);
  }
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function send(handler: Handler, method: string, headers: Record<string, string>, body?: unknown) {
  const response = await handler(new NextRequest('https://moviecal.test/api', {
    body: body === undefined || typeof body === 'string' ? body : JSON.stringify(body),
    headers,
    method,
  }));
  const text = await response.text();

  return { body: text ? JSON.parse(text) : null, status: response.status };
}

const databaseFailure = (code: string, status = 500) => () => Response.json({
  code, details: 'Failing row contains (72712).', hint: null, message: 'zip 72712 is not allowed',
}, { status });

describe.each([
  ['the app', appHomeZip, appNearestZip, BEARER, COOKIES],
  ['the website', webHomeZip, webNearestZip, COOKIES, BEARER],
] as const)('for %s', (_side, home, nearest, signedIn, otherSide) => {
  const every: [string, Handler, unknown][] = [
    ['GET', home.GET, undefined],
    ['PUT', home.PUT, { zip: '72712' }],
    ['DELETE', home.DELETE, undefined],
    ['POST', nearest.POST, LOCATION],
  ];

  it('needs its own kind of sign-in, and takes no other', async () => {
    for (const [method, handler, body] of every) {
      expect((await send(handler, method, otherSide, body)).status, method).toBe(401);
      expect((await send(handler, method, {}, body)).status, method).toBe(401);
    }
    expect(calls).toEqual([]);
  });

  it('reads the caller’s own home ZIP, as them', async () => {
    answer = () => Response.json([{ zip: '72712' }]);

    expect(await send(home.GET, 'GET', signedIn)).toEqual({ body: { zip: '72712' }, status: 200 });
    expect(calls).toHaveLength(1);
    expect(calls[0].authorization).toBe(`Bearer ${TOKEN}`);
    expect(calls[0].url).toContain('/rest/v1/home_zips?');
    expect(calls[0].url).toContain(`user_id=eq.${ANA}`);
  });

  it('says when there is none', async () => {
    expect(await send(home.GET, 'GET', signedIn)).toEqual({ body: { zip: null }, status: 200 });
  });

  it('saves it for the caller, whoever the request names', async () => {
    const body = { userId: BEN, user_id: BEN, zip: '72712' };

    expect(await send(home.PUT, 'PUT', signedIn, body)).toEqual({ body: { zip: '72712' }, status: 200 });
    expect(calls.map(({ method }) => method)).toEqual(['GET', 'POST']);
    expect(calls[1].authorization).toBe(`Bearer ${TOKEN}`);
    expect(JSON.parse(calls[1].body)).toEqual({ user_id: ANA, zip: '72712' });
  });

  describe('checking the theaters near a new one', () => {
    const save = () => send(home.PUT, 'PUT', signedIn, { zip: '72712' });
    const saved = { body: { zip: '72712' }, status: 200 };
    const storedZip = (zip: string) => (method: string) => (
      method === 'GET' ? Response.json([{ zip }]) : new Response(null, { status: 204 })
    );

    it('starts after the answer, for the caller', async () => {
      answer = storedZip('38103');
      expect(await save()).toEqual(saved);
      expect(mocks.after).toHaveBeenCalledTimes(1);
      expect(mocks.check).not.toHaveBeenCalled();

      await mocks.after.mock.calls[0][0]();
      expect(mocks.check).toHaveBeenCalledExactlyOnceWith(
        expect.anything(), { now: expect.any(Date), userId: ANA, zip: '72712' },
      );
    });

    it('has nothing to do when the ZIP code is the same, or was not saved', async () => {
      answer = storedZip('72712');
      expect(await save()).toEqual(saved);
      answer = (method) => (method === 'GET' ? Response.json([]) : databaseFailure('23514', 400)());
      expect((await save()).status).toBe(500);
      expect(mocks.after).not.toHaveBeenCalled();
    });

    it('is left out outside production and without a key', async () => {
      for (const place of ['preview', 'development', undefined]) {
        vi.stubEnv('VERCEL_ENV', place);
        expect(await save()).toEqual(saved);
      }
      vi.stubEnv('VERCEL_ENV', 'production');
      vi.stubEnv('API_CINEMA_KEY', '');
      expect(await save()).toEqual(saved);
      expect(mocks.after).not.toHaveBeenCalled();
    });

    it('never fails the save, whatever goes wrong', async () => {
      mocks.check.mockRejectedValue(new Error('Too few lookups are left this week.'));
      expect(await save()).toEqual(saved);
      await expect(mocks.after.mock.calls[0][0]()).resolves.toBeUndefined();

      mocks.after.mockImplementation(() => { throw new Error('no request'); });
      expect(await save()).toEqual(saved);

      // Not knowing the one before is no reason to refuse, or to skip the check.
      mocks.after.mockReset();
      answer = (method) => (method === 'GET' ? databaseFailure('57014')() : new Response(null, { status: 204 }));
      expect(await save()).toEqual(saved);
      expect(mocks.after).toHaveBeenCalledTimes(1);
    });
  });

  it.each([
    ['no ZIP code', {}], ['a number', { zip: 72712 }], ['four digits', { zip: '7271' }],
    ['ZIP+4', { zip: '72712-1234' }], ['a space', { zip: '72712 ' }], ['a line break', { zip: '72712\n' }],
    ['no JSON', '72712'], ['broken JSON', '{'],
  ])('refuses to save %s', async (_case, body) => {
    expect(await send(home.PUT, 'PUT', signedIn, body))
      .toEqual({ body: { error: 'Enter a five-digit ZIP code.' }, status: 400 });
    expect(calls).toEqual([]);
  });

  it('refuses to save a ZIP code that doesn’t exist, with its own message', async () => {
    expect(await send(home.PUT, 'PUT', signedIn, { zip: '99999' })).toEqual({
      body: { code: 'unknown_zip', error: 'We don’t know that ZIP code. Check it, or use one nearby.' },
      status: 422,
    });
    expect(calls).toEqual([]);
  });

  it('removes only the caller’s, and is safe to repeat', async () => {
    for (let round = 0; round < 2; round += 1) {
      expect(await send(home.DELETE, 'DELETE', signedIn)).toEqual({ body: null, status: 204 });
    }
    expect(calls).toHaveLength(2);
    for (const { authorization, method, url } of calls) {
      expect({ authorization, method }).toEqual({ authorization: `Bearer ${TOKEN}`, method: 'DELETE' });
      expect(new URL(url).search).toBe(`?user_id=eq.${ANA}`);
    }
  });

  it('gives away nothing about a database failure', async () => {
    answer = databaseFailure('23514', 400);

    for (const [method, handler, body] of every.slice(0, 3)) {
      expect(await send(handler, method, signedIn, body))
        .toEqual({ body: { error: 'Internal server error.' }, status: 500 });
    }
    expect(logs).toHaveLength(3);
  });

  it('treats an account deleted meanwhile as signed out', async () => {
    answer = databaseFailure('23503', 409);

    expect((await send(home.PUT, 'PUT', signedIn, { zip: '72712' })).status).toBe(401);
  });

  it('turns a location into a ZIP code, asking and storing nothing', async () => {
    expect(await send(nearest.POST, 'POST', signedIn, LOCATION))
      .toEqual({ body: { zip: '72712' }, status: 200 });
    expect(calls).toEqual([]);
    expect(logs).toEqual([]);
  });

  it('says when a location has no US ZIP code near it', async () => {
    expect(await send(nearest.POST, 'POST', signedIn, { latitude: 51.5, longitude: -0.13 })).toEqual({
      body: {
        code: 'no_zip_nearby',
        error: 'There’s no US ZIP code within 30 miles of you, and showtimes are only for the US. Enter a ZIP code instead.',
      },
      status: 422,
    });
  });

  it.each([
    ['nothing', undefined], ['no longitude', { latitude: 36.37 }],
    ['text', { latitude: '36.37', longitude: '-94.21' }], ['null', { latitude: null, longitude: null }],
    ['too far north', { latitude: 91, longitude: -94.21 }], ['too far west', { latitude: 36.37, longitude: -181 }],
  ])('refuses a location with %s', async (_case, body) => {
    expect(await send(nearest.POST, 'POST', signedIn, body))
      .toEqual({ body: { error: 'A valid latitude and longitude are required.' }, status: 400 });
  });
});
