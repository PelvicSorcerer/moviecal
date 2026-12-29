import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createListOrderAggregate } from '../src/lib/supabase/watchlist/list-order';
import type { ServerSupabaseClient } from '../src/lib/supabase/server';
import { WatchlistAccessError } from '../src/lib/watchlist';
import { buildWatchlistRow, buildWatchlistSummary, createWatchlistRepository } from './support';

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

import * as webOwnPlace from '../src/app/api/watchlist/[id]/own-place/route';
import * as webOwnOrder from '../src/app/api/watchlist/own-order/route';
import * as v1OwnPlace from '../src/app/api/v1/watchlists/[watchlistId]/items/[itemId]/own-place/route';
import * as v1OwnOrder from '../src/app/api/v1/watchlists/[watchlistId]/own-order/route';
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
/** The list's row as the person's own client reads it, null for someone who can't see the list. */
const readListRow = vi.fn();
const from = () => ({ select: () => ({ eq: () => ({ maybeSingle: readListRow }) }) });

/** What the database answers, and whether the person is on the list when it is asked after a refusal. */
function database(answer: { code?: string; data?: unknown }, access: Access = 'authorized', onlyOwner = false) {
  readListRow.mockResolvedValue({
    data: access === 'authorized' ? { only_owner_orders: onlyOwner } : null, error: null,
  });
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

type Handler = (request: NextRequest, context: {
  params: Promise<{ id: string; itemId: string; watchlistId: string }>;
}) => Promise<Response>;

function callWith(handlers: Record<Action, Handler>, credentials: Record<string, string>) {
  return (action: Action, options: Options = {}) => {
    const { headers = credentials, itemId = ITEM, listId = LIST } = options;
    const body = 'body' in options ? options.body : BODIES[action];
    const request = new NextRequest(`https://moviecal.test/api${listId && `?watchlist_id=${listId}`}`, {
      body: typeof body === 'string' ? body : JSON.stringify(body), headers, method: METHODS[action],
    });

    return handlers[action](request, { params: Promise.resolve({ id: itemId, itemId, watchlistId: listId }) });
  };
}

const BEARER = { authorization: `Bearer ${TOKEN}` };
const COOKIE = { cookie: `moviecal-access-token=${TOKEN}; moviecal-refresh-token=refresh` };
const surfaces = {
  app: {
    list: callWith({
      clear: v1Order.DELETE, place: v1Place.PUT, placeLast: v1Order.POST, unplace: v1Place.DELETE,
    }, BEARER),
    own: callWith({
      clear: v1OwnOrder.DELETE, place: v1OwnPlace.PUT, placeLast: v1OwnOrder.POST, unplace: v1OwnPlace.DELETE,
    }, BEARER),
  },
  website: {
    list: callWith({
      clear: webOrder.DELETE, place: webPlace.PUT, placeLast: webOrder.POST, unplace: webPlace.DELETE,
    }, COOKIE),
    own: callWith({
      clear: webOwnOrder.DELETE, place: webOwnPlace.PUT, placeLast: webOwnOrder.POST, unplace: webOwnPlace.DELETE,
    }, COOKIE),
  },
};
const FUNCTIONS = {
  list: {
    clear: 'clear_list_order', place: 'place_watchlist_item',
    placeLast: 'place_watchlist_items_last', unplace: 'unplace_watchlist_item',
  },
  own: {
    clear: 'clear_own_list_order', place: 'place_own_watchlist_item',
    placeLast: 'place_own_watchlist_items_last', unplace: 'unplace_own_watchlist_item',
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  mocks.createServerSupabaseClient.mockImplementation((token?: string) => ({ from, rpc, token }));
  mocks.resolveAuthTokensWithClient.mockImplementation(
    async (_client: unknown, tokens: { accessToken: string } | null) => ({
      refreshedSession: null,
      shouldClearCookies: false,
      user: tokens?.accessToken === TOKEN ? { id: 'user-1' } : null,
    }),
  );
  database({});
});

describe.each([
  ['app', 'list'], ['app', 'own'], ['website', 'list'], ['website', 'own'],
] as const)('through the %s, changing the order of: %s', (surface, order) => {
  const call = surfaces[surface][order];
  const functions = FUNCTIONS[order];

  it.each([
    [{ afterItemId: null }, null, false],
    [{ afterItemId: AFTER, roughly: true }, AFTER, true],
  ])('places one movie with %j', async (body, after_item_id, roughly) => {
    const response = await call('place', { body });

    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
    expect(mocks.createServerSupabaseClient).toHaveBeenLastCalledWith(TOKEN);
    expect(rpc).toHaveBeenCalledExactlyOnceWith(functions.place, {
      after_item_id, roughly, target_item_id: ITEM, target_watchlist_id: LIST,
    });
  });

  it('places several at the end and says how many', async () => {
    database({ data: 2 });
    const itemIds = [AFTER, ITEM, AFTER];
    const response = await call('placeLast', { body: { itemIds } });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ placedCount: 2 });
    expect(rpc).toHaveBeenCalledExactlyOnceWith(functions.placeLast, {
      target_item_ids: itemIds, target_watchlist_id: LIST,
    });
  });

  it('puts one back, and clears the order, as often as asked', async () => {
    for (const action of ['unplace', 'unplace', 'clear', 'clear'] as const) {
      expect((await call(action)).status).toBe(204);
    }

    expect(rpc.mock.calls).toEqual([
      ...Array(2).fill([functions.unplace, { target_item_id: ITEM, target_watchlist_id: LIST }]),
      ...Array(2).fill([functions.clear, { target_watchlist_id: LIST }]),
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

  it.each(ACTIONS)('gives the owner’s choice as the reason only for the list order: %s', async (action) => {
    database({ code: '42501' }, 'authorized', true);
    const response = await call(action);

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual(order === 'list'
      ? { code: 'only_owner_can_change', error: 'Only the list’s owner can change its order.' }
      : { error: 'Watchlist access denied.' });

    database({}, 'authorized', true);
    readListRow.mockClear();
    expect((await call(action)).ok).toBe(true);
    expect(readListRow).not.toHaveBeenCalled();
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

  it('tries again when a movie is being removed, and keeps other failures to itself', async () => {
    database({});
    rpc.mockResolvedValueOnce({ data: null, error: { code: '55P03', message: 'busy' } });
    rpc.mockResolvedValueOnce({ data: null, error: { code: '40P01', message: 'deadlock' } });
    expect((await call('clear')).status).toBe(204);
    expect(rpc).toHaveBeenCalledTimes(3);

    database({ code: 'XX000' });
    const response = await call('clear');
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain('refused');
  });

  it.each(ACTIONS)('refuses %s without the right credentials', async (action) => {
    const wrongKind = surface === 'app' ? COOKIE : BEARER;

    for (const headers of [{}, wrongKind]) {
      expect((await call(action, { headers })).status).toBe(401);
    }

    expect(mocks.createSupabaseWatchlistRepository).not.toHaveBeenCalled();
  });
});

describe.each([['app', v1Order.PATCH, BEARER, COOKIE], ['website', webOrder.PATCH, COOKIE, BEARER]] as const)(
  'through the %s, choosing who can change the list order',
  (_surface, handler, credentials, wrongKind) => {
    const choose = (body: unknown, { headers = credentials, listId = LIST }: Options = {}) => handler(
      new NextRequest(`https://moviecal.test/api?watchlist_id=${listId}`, {
        body: typeof body === 'string' ? body : JSON.stringify(body), headers, method: 'PATCH',
      }),
      { params: Promise.resolve({ watchlistId: listId }) },
    );
    const ONLY_OWNER = { onlyOwnerCanChange: true };

    it.each([true, false])('sets it to %s as the signed-in person', async (onlyOwnerCanChange) => {
      const response = await choose({ onlyOwnerCanChange });

      expect(response.status).toBe(204);
      expect(await response.text()).toBe('');
      expect(mocks.createServerSupabaseClient).toHaveBeenLastCalledWith(TOKEN);
      expect(rpc).toHaveBeenCalledExactlyOnceWith('set_only_owner_orders', {
        only_owner: onlyOwnerCanChange, target_watchlist_id: LIST,
      });
    });

    it.each([[{}], [{ onlyOwnerCanChange: null }], [{ onlyOwnerCanChange: 'true' }], ['{']])(
      'refuses %j and changes nothing',
      async (body) => {
        const response = await choose(body);

        expect(response.status).toBe(400);
        expect(await response.json()).toEqual({ error: 'onlyOwnerCanChange must be true or false.' });
        expect(rpc).not.toHaveBeenCalled();
      },
    );

    it('refuses anyone but the owner, and hides the list from outsiders', async () => {
      database({ code: '42501' }, 'authorized', true);
      const member = await choose(ONLY_OWNER);
      expect(member.status).toBe(403);
      expect(await member.json()).toEqual({ error: 'Watchlist access denied.' });

      for (const access of ['forbidden', 'not_found'] as const) {
        database({ code: '42501' }, access);
        const outsider = await choose(ONLY_OWNER);
        expect(outsider.status).toBe(404);
        expect(await outsider.json()).toEqual(NOT_FOUND);
      }

      expect((await choose(ONLY_OWNER, { listId: '' })).status).toBe(404);
    });

    it('says that a list that isn’t shared has no such choice', async () => {
      database({ code: '22023' });
      const response = await choose(ONLY_OWNER);

      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: 'Only a shared list has this choice.' });
    });

    it('needs the right credentials', async () => {
      for (const headers of [{}, wrongKind]) {
        expect((await choose(ONLY_OWNER, { headers })).status).toBe(401);
      }

      expect(rpc).not.toHaveBeenCalled();
    });
  },
);

it('reads the owner’s choice, and keeps a failure to read it from passing for one', async () => {
  database({}, 'authorized', true);
  const { isListOrderOwnerOnly } = createListOrderAggregate({ userClient: { from, rpc } as unknown as ServerSupabaseClient });

  await expect(isListOrderOwnerOnly(LIST)).resolves.toBe(true);
  readListRow.mockResolvedValue({ data: null, error: null });
  await expect(isListOrderOwnerOnly(LIST)).resolves.toBe(false);
  readListRow.mockResolvedValue({ data: null, error: { code: 'XX000', message: 'refused' } });
  await expect(isListOrderOwnerOnly(LIST)).rejects.toThrow();
});

it('changes no list when the website doesn’t say which', async () => {
  for (const action of ACTIONS) {
    expect((await surfaces.website.list(action, { listId: '' })).status).toBe(404);
    expect((await surfaces.website.own(action, { listId: '' })).status).toBe(404);
  }

  expect(rpc).not.toHaveBeenCalled();
});

it('asks the database who can change the order', async () => {
  database({ data: false });
  const { canChangeListOrder } = createListOrderAggregate({ userClient: { rpc } as unknown as ServerSupabaseClient });

  await expect(canChangeListOrder(LIST)).resolves.toBe(false);
  expect(rpc).toHaveBeenCalledWith('can_change_list_order', { target_watchlist_id: LIST });
});

it('reads the person’s own places, and everyone’s order without saying whose it is', async () => {
  const eq = vi.fn().mockReturnThis();
  const order = vi.fn(async () => ({
    data: [{ item_id: ITEM, placed_at: '2026-12-29T01:00:00+00:00', placed_roughly: true, position: 4 }], error: null,
  }));
  const from = vi.fn(() => ({ eq, order, select: vi.fn().mockReturnThis() }));
  const reads = createListOrderAggregate({ userClient: { from, rpc } as unknown as ServerSupabaseClient });

  await expect(reads.listOwnPlaces('user-1', LIST)).resolves.toEqual({
    [ITEM]: { placedAt: '2026-12-29T01:00:00+00:00', position: 4, roughly: true },
  });
  expect(from).toHaveBeenCalledExactlyOnceWith('watchlist_own_places');
  expect(eq.mock.calls).toEqual([['user_id', 'user-1'], ['watchlist_id', LIST]]);

  await expect(reads.readEveryonesOrder(LIST)).resolves.toBeNull();
  database({ data: { item_ids: [ITEM], not_placed_item_ids: [AFTER], order_count: 2, people_count: 3 } });
  await expect(reads.readEveryonesOrder(LIST)).resolves.toEqual({ itemIds: [ITEM], orderCount: 2, peopleCount: 3 });
  // Someone who left at this very moment.
  database({ code: '42501' });
  await expect(reads.readEveryonesOrder(LIST)).rejects.toBeInstanceOf(WatchlistAccessError);
});

describe('through the website, reading a list to place a movie on it', () => {
  const read = (headers: Record<string, string> = COOKIE, listId = LIST) => webOrder.GET(
    new NextRequest(`https://moviecal.test/api?watchlist_id=${listId}`, { headers }),
  );
  const watched = buildWatchlistRow(603, { id: ITEM });
  const listWatchedMovies = vi.fn(async () => ({ [watched.movie!.id]: '2026-12-20T00:00:00.000Z' }));

  function onList(access: Access) {
    mocks.createSupabaseWatchlistRepository.mockReturnValue(createWatchlistRepository({
      canChangeListOrder: async () => false,
      getWatchlistAccess: async () => (access === 'authorized'
        ? { canEdit: true, status: access, watchlist: buildWatchlistSummary({ id: LIST, kind: 'shared' }) }
        : { status: access }),
      listItemsForWatchlist: async () => [watched, buildWatchlistRow(27205, { id: AFTER })],
      listOwnPlaces: async () => ({ [AFTER]: { placedAt: '2026-12-20T00:00:00.000Z', position: 5, roughly: false } }),
      listWatchedMovies,
    }));
  }

  it('gives the movies the signed-in person still wants to watch, and which orders they can change', async () => {
    onList('authorized');
    const response = await read();

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.items.map((item: { id: string }) => item.id)).toEqual([AFTER]);
    expect(body).toMatchObject({
      items: [{ ownPlace: { position: 5 } }],
      listOrder: { arranged: false, canChange: false },
      ownOrder: { arranged: true, canChange: true },
      watchlist: { id: LIST, kind: 'shared' },
    });
    expect(listWatchedMovies).toHaveBeenCalledWith('user-1', expect.any(Array));
  });

  it('hides the list from outsiders, and needs the website’s own sign-in', async () => {
    for (const access of ['forbidden', 'not_found'] as const) {
      onList(access);
      const response = await read();
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual(NOT_FOUND);
    }

    expect((await read(COOKIE, 'not-a-list')).status).toBe(404);
    expect((await read({})).status).toBe(401);
    expect((await read(BEARER)).status).toBe(401);
  });
});
