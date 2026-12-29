/**
 * MOV-719: from news about a vote to what Apple is sent. Supabase is stubbed at the
 * network, and so is the connection to Apple, which send-plan-news covers.
 *
 * Lane: integration (npm run lane:integration)
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const sendPushes = vi.hoisted(() => vi.fn());
vi.mock('../src/lib/notifications/apple-push', () => ({
  getProviderToken: () => 'provider-token', sendPushes,
}));

import { sendVoteNews } from '../src/lib/notifications/send-vote-news';
import type { VoteNews } from '../src/lib/watchlist-vote';

const news: VoteNews = {
  actorId: 'member-ana', actorName: 'Ana', kind: 'vote-finished',
  recipientIds: ['member-ben', 'member-gone'], startedAt: '2026-12-29T01:00:00.000Z', voteId: 'vote-id',
};
const BEFORE = '2026-12-29T01:10:00+00:00';
const LATER = '2026-12-29T01:20:00+00:00';
const finished = (membership_id: string, finished_at: string | null) => ({ finished_at, membership_id });

let tables: Record<string, unknown[]>;
let asked: URL[];
let status: number;
let logs: string[];

beforeEach(() => {
  asked = [];
  logs = [];
  status = 200;
  tables = {
    push_devices: [
      { confirmed_at: BEFORE, token: 'be01', user_id: 'user-ben' },
      { confirmed_at: BEFORE, token: 'be02', user_id: 'user-ben' },
    ],
    watchlist_memberships: [{ id: 'member-ben', user_id: 'user-ben' }],
    // As the database orders them: the last one first.
    watchlist_vote_people: [finished('member-ana', LATER), finished('member-ben', BEFORE)],
    watchlist_votes: [{ watchlist_id: 'list-id' }],
    watchlists: [{ name: 'Movie night' }],
  };
  sendPushes.mockReset().mockImplementation(async (pushes: unknown[]) => pushes.map(() => ({ status: 200 })));
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon-key');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.example.co');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-key');
  for (const level of ['error', 'warn', 'info', 'log'] as const) {
    vi.spyOn(console, level).mockImplementation((...parts) => void logs.push(
      parts.map((part) => (part instanceof Error ? part.stack : JSON.stringify(part))).join(' '),
    ));
  }
  vi.stubGlobal('fetch', async (input: string | URL) => {
    const url = new URL(input);
    asked.push(url);
    return status === 200 ? Response.json(tables[url.pathname.split('/').pop()!])
      : Response.json({ code: 'XX000', message: 'be01 Ana Movie night' }, { status });
  });
});

afterEach(() => {
  expect(logs.join('\n')).not.toMatch(/be0|Ana|Movie night|user-|member-/);
  expect(asked.map(({ href }) => href).join('\n')).not.toMatch(/be0|answers/);
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('reaches every phone of those still on the list, without a plan’s id, until the vote is over', async () => {
  await sendVoteNews(news);

  const payload = {
    aps: {
      alert: { body: 'Everyone has voted on “Movie night”.', title: 'The result is ready' },
      category: 'tonights-vote', sound: 'default',
    },
    kind: 'vote-finished', voteId: 'vote-id', watchlistId: 'list-id',
  };
  expect(sendPushes.mock.calls).toEqual([[
    [{ deviceToken: 'be01', payload }, { deviceToken: 'be02', payload }],
    { collapseId: 'vote-id', expiresAt: new Date('2026-12-29T13:00:00Z'), providerToken: 'provider-token' },
  ]]);
  const query = (table: string) => Object.fromEntries(
    asked.find(({ pathname }) => pathname.endsWith(`/${table}`))!.searchParams,
  );
  expect(query('watchlist_memberships')).toMatchObject({
    accepted_at: 'not.is.null', id: 'in.(member-ben,member-gone)', watchlist_id: 'eq.list-id',
  });
  expect(query('watchlist_vote_people').order).toBe('finished_at.desc.nullsfirst');
  expect(logs).toEqual([]);
});

it.each<[string, () => void]>([
  ['someone else finished last', () => { tables.watchlist_vote_people.reverse(); }],
  ['movies were added since', () => {
    tables.watchlist_vote_people = [finished('member-ana', null), finished('member-ben', null)];
  }],
  ['the vote has ended', () => { tables.watchlist_vote_people = []; tables.watchlist_votes = []; }],
  ['nobody has notifications on', () => { tables.push_devices = []; }],
  ['the others have left', () => { tables.watchlist_memberships = []; }],
])('sends no result when %s', async (_when, change) => {
  change();
  await sendVoteNews(news);
  expect(sendPushes).not.toHaveBeenCalled();
  expect(logs).toEqual([]);
});

it.each(['vote-started', 'vote-more'] as const)('sends %s while people are voting', async (kind) => {
  tables.watchlist_vote_people = [finished('member-ana', null), finished('member-ben', null)];
  await sendVoteNews({ ...news, kind });
  expect(sendPushes.mock.calls[0][0]).toHaveLength(2);
});

it('never fails when the database or Apple does', async () => {
  sendPushes.mockRejectedValue(new Error('No connection.'));
  await sendVoteNews(news);
  status = 500;
  await sendVoteNews(news);
  expect(logs).toHaveLength(2);
});
