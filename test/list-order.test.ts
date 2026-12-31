import { describe, expect, it, vi } from 'vitest';

import {
  MAX_ITEMS_PLACED_AT_ONCE,
  findOpeningOrder,
  getWatchlistDetail,
  mapWatchlistMovieRow,
  placeItemInListOrder,
  placeItemsLastInListOrder,
  sortByEveryonesOrder,
  sortByListOrder,
  sortByOwnOrder,
  WatchlistInputError,
  type ListPlace,
  type OrderTarget,
} from '../src/lib/watchlist';
import { TEST_USER_IDS, TEST_WATCHLIST_IDS } from '../src/lib/test-data/catalog';
import { buildWatchlistRow, createWatchlistRepository } from './support';

const id = (digit: number) => `${String(digit).repeat(8)}-0000-4000-8000-000000000000`;
const LIST = id(9);
const PLACED_AT = '2026-12-29T01:00:00.000Z';

function item(name: string, position: number | null, addedAt = '2026-12-01T00:00:00.000Z') {
  const listPlace: ListPlace | null = position === null
    ? null
    : { placedAt: PLACED_AT, position, roughly: false };

  return { addedAt, id: name, listPlace };
}

const ids = (items: Array<{ id: string }>) => items.map((entry) => entry.id);

describe('sortByListOrder', () => {
  it('puts placed movies first by place, then the rest, oldest added first', () => {
    const items = [
      item('new', null, '2026-12-20T00:00:00.000Z'),
      item('tenth', 10, '2026-12-01T00:00:00.000Z'),
      item('old', null, '2026-12-02T00:00:00.000Z'),
      item('second', 2, '2026-12-25T00:00:00.000Z'),
    ];

    expect(ids(sortByListOrder(items))).toEqual(['second', 'tenth', 'old', 'new']);
    expect(ids(items)).toEqual(['new', 'tenth', 'old', 'second']);
    // A tie goes by id, so the order never jumps.
    expect(ids(sortByListOrder([item('b', null), item('a', null)]))).toEqual(['a', 'b']);
  });
});

it('sorts by the person’s own order and by everyone’s the same way', () => {
  const { listPlace: second } = item('', 2);
  const items = [
    { ...item('a', 1), everyonesPlace: 10, ownPlace: null },
    { ...item('b', 2), everyonesPlace: null, ownPlace: null },
    { ...item('c', 3), everyonesPlace: 9, ownPlace: second },
  ];

  expect(ids(sortByOwnOrder(items))).toEqual(['c', 'a', 'b']);
  expect(ids(sortByEveryonesOrder(items))).toEqual(['c', 'a', 'b']);
});

it.each([
  [true, true, 'list'], [true, false, 'list'], [false, true, 'own'], [false, false, 'soonest'],
])('with a list order: %s and an own order: %s, opens on %s', (list, own, opensOn) => {
  const state = (arranged: boolean) => ({ arranged, canChange: true });

  expect(findOpeningOrder({ listOrder: state(list), ownOrder: state(own) })).toBe(opensOn);
});

describe('own and everyone’s order in a list’s details', () => {
  const rows = [buildWatchlistRow(603, { id: id(1) }), buildWatchlistRow(603, { id: id(2) })];
  const isListOrderOwnerOnly = vi.fn(async () => true);
  const listOwnPlaces = vi.fn(async () => ({ [id(2)]: { placedAt: PLACED_AT, position: 5, roughly: false } }));
  const readEveryonesOrder = vi.fn(async () => ({ itemIds: [id(2)], orderCount: 2, peopleCount: 3 }));
  const read = (watchlistId: string) => getWatchlistDetail({
    actorUserId: TEST_USER_IDS.OWNER,
    repository: createWatchlistRepository({
      listItemsForWatchlist: async () => rows, isListOrderOwnerOnly, listOwnPlaces, readEveryonesOrder,
    }),
    watchlistId,
  });

  it('gives both for a shared list, counted from 1 for everyone’s', async () => {
    const detail = await read(TEST_WATCHLIST_IDS.SHARED);

    expect(listOwnPlaces).toHaveBeenCalledExactlyOnceWith(TEST_USER_IDS.OWNER, TEST_WATCHLIST_IDS.SHARED);
    expect(detail).toMatchObject({
      everyonesOrder: { orderCount: 2, peopleCount: 3 },
      items: [
        { everyonesPlace: null, ownPlace: null },
        { everyonesPlace: 1, ownPlace: { placedAt: PLACED_AT, position: 5, roughly: false } },
      ],
      listOrder: { arranged: false, onlyOwnerCanChange: true },
      ownOrder: { arranged: true, canChange: true },
    });
    expect(detail.everyonesOrder).not.toHaveProperty('itemIds');
  });

  it('asks for none of it on a list that isn’t shared', async () => {
    isListOrderOwnerOnly.mockClear();
    listOwnPlaces.mockClear();
    readEveryonesOrder.mockClear();

    expect(await read(TEST_WATCHLIST_IDS.PERSONAL)).toMatchObject({
      everyonesOrder: null,
      items: [{ everyonesPlace: null, ownPlace: null }, { everyonesPlace: null, ownPlace: null }],
      listOrder: { onlyOwnerCanChange: false },
      ownOrder: { arranged: false, canChange: false },
    });
    expect(isListOrderOwnerOnly).not.toHaveBeenCalled();
    expect(listOwnPlaces).not.toHaveBeenCalled();
    expect(readEveryonesOrder).not.toHaveBeenCalled();
  });
});

it('gives places, and goes by the database on who can change them', async () => {
  const detail = await getWatchlistDetail({
    actorUserId: TEST_USER_IDS.OWNER,
    repository: createWatchlistRepository({
      canChangeListOrder: async () => false,
      listItemsForWatchlist: async () => [
        buildWatchlistRow(603, { placed_at: PLACED_AT, placed_roughly: true, position: 3 }),
        buildWatchlistRow(603, { placed_at: null, placed_roughly: false, position: null }),
      ],
    }),
    watchlistId: TEST_WATCHLIST_IDS.SHARED,
  });

  expect(detail.watchlist.canEdit).toBe(true);
  expect(detail.listOrder).toEqual({ arranged: true, canChange: false, onlyOwnerCanChange: false });
  expect(detail.items.map((entry) => entry.listPlace)).toEqual([
    { placedAt: PLACED_AT, position: 3, roughly: true },
    null,
  ]);
});

describe('what the order functions accept', () => {
  const placeItem = vi.fn(async () => {});
  const placeLast = vi.fn(async ({ itemIds }: OrderTarget & { itemIds: string[] }) => itemIds.length);
  const repository = createWatchlistRepository({
    placeItemInListOrder: placeItem,
    placeItemsLastInListOrder: placeLast,
  });

  it('reads ids in capitals, as Swift writes them', async () => {
    await placeItemInListOrder({
      afterItemId: id(2).toUpperCase(),
      itemId: id(1).toUpperCase(),
      order: 'own',
      repository,
      roughly: undefined,
      watchlistId: LIST.toUpperCase(),
    });

    expect(placeItem).toHaveBeenCalledWith({
      afterItemId: id(2), itemId: id(1), order: 'own', roughly: false, watchlistId: LIST,
    });
  });

  it('takes as many ids as a request may hold, and not one more', async () => {
    const place = (count: number) => placeItemsLastInListOrder({
      itemIds: Array.from({ length: count }, () => id(1)), order: 'list', repository, watchlistId: LIST,
    });

    await expect(place(MAX_ITEMS_PLACED_AT_ONCE)).resolves.toBe(MAX_ITEMS_PLACED_AT_ONCE);
    placeLast.mockClear();
    await expect(place(MAX_ITEMS_PLACED_AT_ONCE + 1)).rejects.toBeInstanceOf(WatchlistInputError);
    expect(placeLast).not.toHaveBeenCalled();
  });
});

it('says that an old movie found only far from home has left theaters, on a list alone', async () => {
  const row = buildWatchlistRow(603);
  const day = new Date().toISOString();
  const facts = (playing: number[]) => ({
    nearby_theaters: {
      complete: { checkedOn: day.slice(0, 10), showingsOn: day.slice(0, 10) },
      playing: new Map(playing.map((tmdbId) => [tmdbId, day.slice(0, 10)])),
      unmatchedTitles: new Set<string>(),
    },
    theater_check: { checkedAt: day, playingTmdbIds: new Set([603]), unmatchedTitles: new Set<string>() },
  });
  const far = { ...row, movie: { ...row.movie!, ...facts([]) } };
  const near = { ...row, movie: { ...row.movie!, ...facts([603]) } };
  const detail = await getWatchlistDetail({
    actorUserId: TEST_USER_IDS.OWNER,
    repository: createWatchlistRepository({ listItemsForWatchlist: async () => [far, near] }),
    watchlistId: TEST_WATCHLIST_IDS.SHARED,
  });

  expect(detail.items.map(({ movie }) => [movie.theaterStatus, movie.nearHome?.status]))
    .toEqual([['left', 'no'], ['playing', 'yes']]);
  // Friends, votes and plans read movies this way.
  expect(mapWatchlistMovieRow(far.movie).theaterStatus).toBe('playing');
});
