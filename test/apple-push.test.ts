/** MOV-662: the signed token and the connection to Apple, against a local HTTP/2 server. */
import { generateKeyPairSync, verify } from 'node:crypto';
import { createServer, type IncomingHttpHeaders, type ServerHttp2Session } from 'node:http2';
import type { AddressInfo } from 'node:net';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const pem = privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
const NOW = Date.parse('2027-01-05T18:00:00Z');
const MINUTE = 60_000;

const decode = (part: string) => JSON.parse(Buffer.from(part, 'base64url').toString());

/** A fresh copy each time, because it remembers the token and what it has said. */
async function load() {
  vi.resetModules();

  return import('../src/lib/notifications/apple-push');
}

let logs: string[];

beforeEach(() => {
  logs = [];
  vi.stubEnv('APPLE_PUSH_PRIVATE_KEY', pem);
  vi.stubEnv('APPLE_PUSH_KEY_ID', 'ABC123DEFG');
  for (const level of ['error', 'warn', 'info', 'log'] as const) {
    vi.spyOn(console, level).mockImplementation((...parts) => void logs.push(JSON.stringify(parts)));
  }
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('the signed token', () => {
  it('says who is sending, and Apple can check it', async () => {
    const token = (await load()).getProviderToken(NOW)!;
    const [header, claims, signature] = token.split('.');

    expect(decode(header)).toEqual({ alg: 'ES256', kid: 'ABC123DEFG' });
    expect(decode(claims)).toEqual({ iat: NOW / 1000, iss: '6KP4VA8F3S' });
    expect(verify(
      'sha256', Buffer.from(`${header}.${claims}`),
      { dsaEncoding: 'ieee-p1363', key: publicKey }, Buffer.from(signature, 'base64url'),
    )).toBe(true);
  });

  it('is the same for 40 minutes, then a new one', async () => {
    const { getProviderToken } = await load();
    const first = getProviderToken(NOW);

    expect(getProviderToken(NOW + 40 * MINUTE - 1)).toBe(first);
    const second = getProviderToken(NOW + 40 * MINUTE)!;
    expect(decode(second.split('.')[1]).iat).toBe((NOW + 40 * MINUTE) / 1000);
    expect(getProviderToken(NOW + 60 * MINUTE)).toBe(second);
  });

  it.each([
    ['with escaped line breaks', pem.replaceAll('\n', '\\n')],
    ['in quotes', `"${pem}"`],
    ['without its first and last lines', pem.split('\n').slice(1, -2).join('')],
  ])('reads a key pasted %s', async (_, value) => {
    vi.stubEnv('APPLE_PUSH_PRIVATE_KEY', value);

    expect((await load()).getProviderToken(NOW)).toEqual(expect.any(String));
    expect(logs).toEqual([]);
  });

  it.each(['APPLE_PUSH_PRIVATE_KEY', 'APPLE_PUSH_KEY_ID'])('is null without %s, said once', async (name) => {
    vi.stubEnv(name, ' ');
    const { getProviderToken } = await load();

    expect([getProviderToken(), getProviderToken()]).toEqual([null, null]);
    expect(logs).toHaveLength(1);
  });

  it.each([
    ['cut short', pem.slice(0, 90)],
    ['for another curve', generateKeyPairSync('ec', { namedCurve: 'P-384' }).privateKey
      .export({ format: 'pem', type: 'pkcs8' }).toString()],
  ])('is null for a key that is %s, without showing it', async (_, value) => {
    vi.stubEnv('APPLE_PUSH_PRIVATE_KEY', value);

    expect((await load()).getProviderToken()).toBeNull();
    expect(logs).toEqual(['["APPLE_PUSH_PRIVATE_KEY could not be read as an Apple key."]']);
  });
});

describe('sending', () => {
  const PHONES = ['aa11', 'bb22', 'cc33'];
  const payload = { kind: 'started' };
  const expiresAt = new Date('2027-01-06T18:00:00.900Z');
  let requests: Array<{ body: string; headers: IncomingHttpHeaders }>;
  let sessions: ServerHttp2Session[];
  let answer: (phone: string) => { body?: string; status: number } | null;
  let origin: string;
  let busiest: number;
  let server: ReturnType<typeof createServer>;

  beforeEach(async () => {
    requests = [];
    sessions = [];
    busiest = 0;
    answer = () => ({ status: 200 });
    let open = 0;
    // Like Apple before it has seen a good token: one at a time.
    server = createServer({ settings: { maxConcurrentStreams: 1 } });
    server.on('session', (session) => sessions.push(session));
    server.on('stream', (stream, headers) => {
      let body = '';
      busiest = Math.max(busiest, open += 1);
      stream.on('close', () => { open -= 1; });
      stream.on('error', () => {});
      stream.setEncoding('utf8').on('data', (chunk) => { body += chunk; }).on('end', () => {
        requests.push({ body, headers });
        const reply = answer(headers[':path']!.split('/').pop()!);
        if (!reply) return;
        stream.respond({ ':status': reply.status });
        stream.end(reply.body);
      });
    });
    await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    for (const session of sessions) session.destroy();
    await new Promise((resolve) => { server.close(resolve); });
    for (const secret of [...PHONES, 'provider-token', 'started']) {
      expect(logs.join()).not.toContain(secret);
    }
  });

  const send = async (change: object = {}) => (await load()).sendPushes(
    PHONES.map((deviceToken) => ({ deviceToken, payload })),
    { collapseId: 'plan-id', expiresAt, origin, providerToken: 'provider-token', ...change },
  );

  it('sends every phone its notification over one connection', async () => {
    expect(await send()).toEqual(PHONES.map(() => ({ reason: null, status: 200, timestamp: null })));
    expect(sessions).toHaveLength(1);
    expect(busiest).toBe(1);
    expect(requests.map(({ body }) => JSON.parse(body))).toEqual(PHONES.map(() => payload));
    expect(requests.map(({ headers }) => headers[':path'])).toEqual(PHONES.map((phone) => `/3/device/${phone}`));
    expect(requests[0].headers).toMatchObject({
      ':method': 'POST',
      'apns-collapse-id': 'plan-id',
      'apns-expiration': String(Date.parse('2027-01-06T18:00:00Z') / 1000),
      'apns-priority': '10',
      'apns-push-type': 'alert',
      'apns-topic': 'com.pelvicsorcerer.moviecal',
      authorization: 'bearer provider-token',
    });
    expect(logs).toEqual([]);
  });

  it('returns what Apple says about each phone', async () => {
    answer = (phone) => ({
      aa11: { body: '{"reason":"Unregistered","timestamp":1799000000000}', status: 410 },
      bb22: { body: '{"reason":"Not a name: bb22"}', status: 400 },
      cc33: { body: 'oops', status: 503 },
    })[phone]!;

    expect(await send()).toEqual([
      { reason: 'Unregistered', status: 410, timestamp: 1799000000000 },
      { reason: null, status: 400, timestamp: null },
      { reason: null, status: 503, timestamp: null },
    ]);
  });

  it('gives up after the time limit and keeps the answers it has', async () => {
    answer = (phone) => (phone === 'bb22' ? null : { status: 200 });

    expect(await send({ timeoutMs: 200 })).toEqual([
      { reason: null, status: 200, timestamp: null }, null, null,
    ]);
    expect(logs).toEqual(['["Apple did not answer about some notifications.",{"sent":3,"unanswered":2}]']);
  });

  it('survives a connection that ends halfway', async () => {
    answer = () => {
      sessions[0].destroy();
      return null;
    };

    expect(await send()).toEqual([null, null, null]);
  });

  it('survives when Apple can’t be reached', async () => {
    expect(await send({ origin: 'http://127.0.0.1:1' })).toEqual([null, null, null]);
    expect(logs).toHaveLength(1);
  });
});
