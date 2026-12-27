/**
 * MOV-662: from news about a plan to what Apple is sent and what is forgotten
 * afterwards. Supabase is stubbed, and Apple is a local HTTP/2 server.
 *
 * Lane: integration (npm run lane:integration)
 */
import { generateKeyPairSync } from 'node:crypto';
import { createServer } from 'node:http2';
import type { AddressInfo } from 'node:net';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let origin = '';
vi.mock('../src/lib/notifications/apple-push', async (load) => {
  const real = await load<typeof import('../src/lib/notifications/apple-push')>();

  return {
    ...real,
    sendPushes: (...[pushes, options]: Parameters<typeof real.sendPushes>) =>
      real.sendPushes(pushes, { ...options, origin, timeoutMs: 1_000 }),
  };
});

import type { PlanNews } from '../src/lib/friends/plan-news';
import { sendPlanNews } from '../src/lib/notifications/send-plan-news';

const PLAN = '11111111-1111-4111-8111-111111111111';
const NOW = new Date('2027-01-09T18:00:00Z');
const CONFIRMED = '2027-01-08T12:00:00.123456+00:00';
const PEM = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey
  .export({ format: 'pem', type: 'pkcs8' }).toString();
const PHONES = [
  { confirmed_at: CONFIRMED, token: 'be01', user_id: 'user-ben' },
  { confirmed_at: '2027-01-08T13:00:00+00:00', token: 'be02', user_id: 'user-ben' },
  { confirmed_at: CONFIRMED, token: 'ca01', user_id: 'user-cat' },
];
const news: PlanNews = {
  actorName: 'Ana', kind: 'picked', movieTitle: 'Dune: Part Three', planId: PLAN,
  recipients: [
    { isGoing: true, memberId: 'member-ben' },
    { isGoing: false, memberId: 'member-cat' },
    { isGoing: true, memberId: 'member-gone' },
  ],
  time: { startsAt: '2027-01-09T19:00', timeZone: 'America/Chicago' },
};

let server: ReturnType<typeof createServer>;
let replies: Record<string, { body?: object; status: number }>;
let pushed: Array<{ body: string; expiration: number; phone: string }>;
let calls: Array<{ method: string; url: URL }>;
let logs: string[];
let phones: typeof PHONES;
let databaseStatus: number;

beforeEach(async () => {
  replies = {};
  pushed = [];
  calls = [];
  logs = [];
  phones = PHONES;
  databaseStatus = 200;
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.example.co');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon-key');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-key');
  vi.stubEnv('APPLE_PUSH_PRIVATE_KEY', PEM);
  vi.stubEnv('APPLE_PUSH_KEY_ID', 'ABC123DEFG');
  for (const level of ['error', 'warn', 'info', 'log'] as const) {
    vi.spyOn(console, level).mockImplementation((...parts) => void logs.push(
      parts.map((part) => (part instanceof Error ? part.stack : JSON.stringify(part))).join(' '),
    ));
  }
  vi.stubGlobal('fetch', async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(input);
    calls.push({ method: init.method ?? 'GET', url });
    if (databaseStatus !== 200) {
      return Response.json({ code: 'XX000', message: 'be01 Ana' }, { status: databaseStatus });
    }
    if (init.method === 'DELETE') return new Response(null, { status: 204 });

    return Response.json(url.pathname.endsWith('/friend_circle_members')
      ? [{ id: 'member-ben', user_id: 'user-ben' }, { id: 'member-cat', user_id: 'user-cat' }]
      : phones);
  });
  server = createServer();
  server.on('stream', (stream, headers) => {
    const phone = headers[':path']!.split('/').pop()!;
    let body = '';
    stream.setEncoding('utf8').on('data', (chunk) => { body += chunk; }).on('end', () => {
      pushed.push({ body, expiration: Number(headers['apns-expiration']), phone });
      const reply = replies[phone] ?? { status: 200 };
      stream.respond({ ':status': reply.status });
      stream.end(reply.body && JSON.stringify(reply.body));
    });
  });
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  // Whatever happened, no log names a phone, a person or a movie, and no address a phone.
  expect(logs.join('\n')).not.toMatch(/be0|ca01|Ana|Dune|user-|member-|PRIVATE KEY/);
  expect(calls.map(({ url }) => url.href).join('\n')).not.toMatch(/be0|ca01/);
  await new Promise((resolve) => { server.close(resolve); });
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const forgotten = () => calls.filter(({ method }) => method === 'DELETE')
  .map(({ url }) => Object.fromEntries(url.searchParams));

describe('sendPlanNews', () => {
  it('reaches every phone of those still in the circle, in their own words', async () => {
    await sendPlanNews(news);

    const title = 'Dune: Part Three: Sat, Jan 9 at 7:00 PM';
    const payload = (body: string) => ({
      aps: { alert: { body, title }, category: 'movie-plan', sound: 'default' },
      kind: 'picked',
      planId: PLAN,
    });
    const going = payload('You’re going. Can’t make it? Drop out in the app.');
    expect(pushed.map(({ body, phone }) => [phone, JSON.parse(body)])).toEqual([
      ['be01', going], ['be02', going], ['ca01', payload('Join in the app if you’d like to come.')],
    ]);
    // 7 PM at the theater, which is sooner than a day ahead.
    expect(pushed[0].expiration).toBe(Date.parse('2027-01-10T01:00:00Z') / 1000);
    expect(forgotten()).toEqual([]);
    expect(logs).toEqual([]);
  });

  it('keeps trying for a day when no time is near, and stays under 4 KB', async () => {
    await sendPlanNews({
      ...news, actorName: '🎬'.repeat(40), kind: 'started', movieTitle: '🎬'.repeat(500), time: null,
    });

    expect(pushed[0].expiration).toBe(Date.parse('2027-01-10T18:00:00Z') / 1000);
    expect(Buffer.byteLength(pushed[0].body)).toBeLessThan(4096);
  });

  it('forgets the phones Apple says are gone, and not one confirmed since', async () => {
    const goneAt = (moment: string) => ({
      body: { reason: 'Unregistered', timestamp: Date.parse(moment) }, status: 410,
    });
    replies = {
      be01: goneAt('2027-01-08T12:30:00Z'),
      be02: goneAt('2027-01-08T12:30:00Z'),
      ca01: { body: { reason: 'BadDeviceToken' }, status: 400 },
    };
    await sendPlanNews(news);

    expect(forgotten()).toEqual([
      { confirmed_at: `eq.${CONFIRMED}`, user_id: 'eq.user-ben' },
      { confirmed_at: `eq.${CONFIRMED}`, user_id: 'eq.user-cat' },
    ]);
  });

  it.each([
    [403, 'InvalidProviderToken'], [400, 'BadTopic'], [429, 'TooManyRequests'],
    [503, 'ServiceUnavailable'],
  ])('keeps every phone after %i %s, and logs the reason', async (status, reason) => {
    replies = { be01: { body: { reason }, status }, be02: { body: { reason }, status } };
    await sendPlanNews(news);

    expect(pushed).toHaveLength(3);
    expect(forgotten()).toEqual([]);
    expect(logs).toEqual([expect.stringContaining(`{"answer":"${status} ${reason}","phones":2}`)]);
  });

  it('asks nothing of Apple when nobody has notifications on', async () => {
    phones = [];
    await sendPlanNews(news);

    expect(pushed).toEqual([]);
    expect(logs).toEqual([]);
  });

  it('does nothing without the key', async () => {
    vi.stubEnv('APPLE_PUSH_PRIVATE_KEY', '');
    await sendPlanNews(news);

    expect([calls, pushed]).toEqual([[], []]);
  });

  it('never fails when the database or Apple does', async () => {
    origin = 'http://127.0.0.1:1';
    await sendPlanNews(news);
    databaseStatus = 500;
    await sendPlanNews(news);

    expect(forgotten()).toEqual([]);
    expect(logs).toHaveLength(2);
  });
});
