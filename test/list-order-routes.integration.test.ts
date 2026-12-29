import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createListOrderAggregate } from '../src/lib/supabase/watchlist/list-order';
import type { ServerSupabaseClient } from '../src/lib/supabase/server';
import { buildWatchlistSummary, createWatchlistRepository } from './support';

const mocks = vi.hoisted(() => ({
  createServerSupabaseClient: vi.fn(),
  createSupabaseWatchlistRepository: vi.fn(),
  resolveAuthTokensWithClient: vi.fn(),
}));

vi.mock('../src/lib/auth/identity', () => ({
  resolveAuthTokensWithClient: mocks.resolveAuthTokensWithClient,
}));
vi.mock('../src/lib/supabase/server', () => ({
  createServerSupabaseClient: mocks.createServerSupabaseClient,
  createServerSupabaseServiceRoleClient: vi.fn(() => ({ name: 'service-role-client' })),
}));
vi.mock('../src/lib/supabase/watchlist', () => ({
  createSupabaseWatchlistRepository: mocks.createSupabaseWatchlistRepository,
}));

import * as webPlace from '../src/app/api/watchlist/[id]/place/route';
import * as webOrder from '../src/app/api/watchlist/order/route';
import * as v1Place from '../src/app/api/v1/watchlists/[watchlistId]/items/[itemId]/place/route';
import * as v1Order from '../src/app/api/v1/watchlists/[watchlistId]/order/route';

const TOKEN = 'valid-token';
const LIST = '10000000-0000-4000-8000-000000000001';
const ITEM = '20000000-0000-4000-8000-000000000001';
const AFTER = '20000000-0000-4000-8000-000000000002';
const NOT_FOUND = { error: 'Watchlist not found.' };

type Access = 'authorized' | 'forbidden' | 'not_found';
type Action = 'clear' | 'place' | 'placeLast' | 'unplace';
interface Options { body?: unknown; headers?: Record<string, string>; itemId?: string; listId?: string }

const rpc = vi.fn();

/** What the database answers, and whether the person is on the list when it is asked after a refusal. */
function database(answer: { code?: string; data?: unknown }, access: Access = 'authorized') {
  rpc.mockResolvedValue({
    data: answer.data ?? null,
    error: answer.code ? { code: answer.code, message: 'refused' } : null,
  });
  mocks.createSupabaseWatchlistRepository.mockImplementation(
    ({ userClient }: { userClient: ServerSupabaseClient }) => ({
      ...createWatchlistRepository({
        getWatchlistAccess: async () => (access === 'authorized'
          ? { canEdit: true, status: access, watchlist: buildWatchlistSummary({ id: LIST }) }
          : { status: access }),
      }),
      ...createListOrderAggregate({ userClient }),
    }),
  );
}

const METHODS = { clear: 'DELETE', place: 'PUT', placeLast: 'POST', unplace: 'DELETE' } as const;
const BODIES = { clear: undefined, place: { afterItemId: AFTER }, placeLast: { itemIds: [ITEM] }, unplace: undefined };
const ACTIONS = Object.keys(METHODS) as Action[];

function init(action: Action, options: Options, credentials: Record<string, string>) {
  const body = 'body' in options ? options.body : BODIES[action];

  return {
    body: typeof body === 'string' ? body : JSON.stringify(body),
    headers: options.headers ?? credentials,
    method: METHODS[action],
  };
}

const surfaces = {
  app(action: Action, options: Options = {}) {
    const { itemId = ITEM, listId = LIST } = options;
    const request = new Request(
      'https://moviecal.test/api/v1',
      init(action, options, { authorization: `Bearer ${TOKEN}` }),
    );
    const context = { params: Promise.resolve({ itemId, watchlistId: listId }) };

    switch (action) {
      case 'clear': return v1Order.DELETE(request, context);
      case 'place': return v1Place.PUT(request, context);
      case 'placeLast': return v1Order.POST(request, context);
      case 'unplace': return v1Place.DELETE(request, context);
    }
  },
  website(action: Action, options: Options = {}) {
    const { itemId = ITEM, listId = LIST } = options;
    const request = new NextRequest(
      `https://moviecal.test/api/watchlist${listId && `?watchlist_id=${listId}`}`,
      init(action, options, { cookie: `moviecal-access-token=${TOKEN}; moviecal-refresh-token=refresh` }),
    );
    const context = { params: Promise.resolve({ id: itemId }) };

    switch (action) {
      case 'clear': return webOrder.DELETE(request);
      case 'place': return webPlace.PUT(request, context);
      case 'placeLast': return webOrder.POST(request);
      case 'unplace': return webPlace.DELETE(request, context);
    }
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  mocks.createServerSupabaseClient.mockImplementation((token?: string) => ({ rpc, token }));
  mocks.resolveAuthTokensWithClient.mockImplementation(
    async (_client: unknown, tokens: { accessToken: string } | null) => ({
      refreshedSession: null,
      shouldClearCookies: false,
      user: tokens?.accessToken === TOKEN ? { id: 'user-1' } : null,
    }),
  );
  database({});
});

describe.each(['app', 'website'] as const)('changing a list’s order through the %s', (surface) => {
  const call = surfaces[surface];

  it('acts as the signed-in person', async () => {
    expect((await call('clear')).status).toBe(204);
    expect(mocks.createSupabaseWatchlistRepository).toHaveBeenCalledWith(
      expect.objectContaining({ userClient: { rpc, token: TOKEN } }),
    );
  });

  it.each([
    [{ afterItemId: AFTER }, AFTER, false],
    [{ afterItemId: null }, null, false],
    [{ afterItemId: AFTER, roughly: true }, AFTER, true],
  ])('places one movie with %j', async (body, after_item_id, roughly) => {
    const response = await call('place', { body });

    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
    expect(rpc).toHaveBeenCalledExactlyOnceWith('place_watchlist_item', {
      after_item_id, roughly, target_item_id: ITEM, target_watchlist_id: LIST,
    });
  });

  it('places several at the end and says how many', async () => {
    database({ data: 2 });
    const itemIds = [AFTER, ITEM, AFTER];
    const response = await call('placeLast', { body: { itemIds } });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ placedCount: 2 });
    expect(rpc).toHaveBeenCalledExactlyOnceWith('place_watchlist_items_last', {
      target_item_ids: itemIds, target_watchlist_id: LIST,
    });
  });

  it('puts one back, and clears the order, as often as asked', async () => {
    for (const action of ['unplace', 'unplace', 'clear', 'clear'] as const) {
      expect((await call(action)).status).toBe(204);
    }

    expect(rpc.mock.calls).toEqual([
      ...Array(2).fill(['unplace_watchlist_item', { target_item_id: ITEM, target_watchlist_id: LIST }]),
      ...Array(2).fill(['clear_list_order', { target_watchlist_id: LIST }]),
    ]);
  });

  it.each<[string, Action, unknown]>([
    ['no movie to go after', 'place', {}],
    ['one that isn’t an id', 'place', { afterItemId: 'first' }],
    ['the movie itself', 'place', { afterItemId: ITEM }],
    ['roughly as text', 'place', { afterItemId: null, roughly: 'yes' }],
    ['a body that isn’t JSON', 'place', '{'],
    ['no list of ids', 'placeLast', {}],
    ['one id instead of a list', 'placeLast', { itemIds: ITEM }],
    ['an entry that isn’t an id', 'placeLast', { itemIds: [ITEM, 7] }],
    ['too many ids', 'placeLast', { itemIds: Array(1001).fill(ITEM) }],
  ])('refuses %s and changes nothing', async (_name, action, body) => {
    const response = await call(action, { body });

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: expect.any(String) });
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each(ACTIONS)('answers %s alike for an outsider and an unknown list', async (action) => {
    for (const access of ['forbidden', 'not_found'] as const) {
      database({ code: '42501' }, access);
      const response = await call(action);

      expect(response.status).toBe(404);
      expect(await response.json()).toEqual(NOT_FOUND);
    }

    rpc.mockClear();
    const malformed = await call(action, { listId: 'not-a-list' });

    expect(malformed.status).toBe(404);
    expect(await malformed.json()).toEqual(NOT_FOUND);
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each(ACTIONS)('tells someone on the list that they can’t %s', async (action) => {
    database({ code: '42501' });
    const response = await call(action);

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'Watchlist access denied.' });
  });

  it.each(['place', 'unplace'] as const)('answers 404 to %s for a movie not on the list', async (action) => {
    database({ code: 'MC011' });

    for (const itemId of [ITEM, 'not-an-item']) {
      const response = await call(action, { itemId });

      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ error: 'Watchlist item not found.' });
    }
  });

  it('says that the movie to go after is gone', async () => {
    database({ code: 'MC012' });
    const response = await call('place');

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      code: 'after_item_not_placed', error: expect.any(String),
    });
  });

  it('tries again when it met another change, and keeps other failures to itself', async () => {
    database({});
    rpc.mockResolvedValueOnce({ data: null, error: { code: '40P01', message: 'deadlock' } });
    expect((await call('clear')).status).toBe(204);
    expect(rpc).toHaveBeenCalledTimes(2);

    database({ code: 'XX000' });
    const response = await call('clear');
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain('refused');
  });

  it.each(ACTIONS)('refuses %s without the right credentials', async (action) => {
    const wrongKind: Record<string, string> = surface === 'app'
      ? { cookie: `moviecal-access-token=${TOKEN}; moviecal-refresh-token=refresh` }
      : { authorization: `Bearer ${TOKEN}` };

    for (const headers of [{}, wrongKind]) {
      expect((await call(action, { headers })).status).toBe(401);
    }

    expect(mocks.createSupabaseWatchlistRepository).not.toHaveBeenCalled();
  });
});

it('changes no list when the website doesn’t say which', async () => {
  for (const action of ACTIONS) {
    expect((await surfaces.website(action, { listId: '' })).status).toBe(404);
  }

  expect(rpc).not.toHaveBeenCalled();
});

it('asks the database who can change the order', async () => {
  const { canChangeListOrder } = createListOrderAggregate({
    userClient: { rpc } as unknown as ServerSupabaseClient,
  });

  database({ data: false });
  await expect(canChangeListOrder(LIST)).resolves.toBe(false);
  expect(rpc).toHaveBeenCalledWith('can_change_list_order', { target_watchlist_id: LIST });

  database({ code: 'XX000' });
  await expect(canChangeListOrder(LIST)).rejects.toThrow('Supabase request failed.');
});
