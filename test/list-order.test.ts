import { describe, expect, it, vi } from 'vitest';

import {
  MAX_ITEMS_PLACED_AT_ONCE,
  getWatchlistDetail,
  placeItemInListOrder,
  placeItemsLastInListOrder,
  sortByListOrder,
  WatchlistInputError,
  type ListPlace,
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
  });

  it('settles a tie by id, so the order never jumps', () => {
    expect(ids(sortByListOrder([item('b', null), item('a', null)]))).toEqual(['a', 'b']);
  });

  it('keeps an arranged list in order when some of its movies are left out', () => {
    expect(ids(sortByListOrder([item('c', 7), item('a', 1)]))).toEqual(['a', 'c']);
  });
});

describe('getWatchlistDetail', () => {
  const read = (rows: ReturnType<typeof buildWatchlistRow>[], canChange = true) => getWatchlistDetail({
    actorUserId: TEST_USER_IDS.OWNER,
    repository: createWatchlistRepository({
      canChangeListOrder: async () => canChange,
      listItemsForWatchlist: async () => rows,
    }),
    watchlistId: TEST_WATCHLIST_IDS.SHARED,
  });

  it('says that nobody arranged a list', async () => {
    const detail = await read([buildWatchlistRow()]);

    expect(detail.listOrder).toEqual({ arranged: false, canChange: true });
    expect(detail.items[0].listPlace).toBeNull();
  });

  it('gives places, and goes by the database on who can change them', async () => {
    const detail = await read([
      buildWatchlistRow(603, { placed_at: PLACED_AT, placed_roughly: true, position: 3 }),
      buildWatchlistRow(603, { placed_at: null, placed_roughly: false, position: null }),
    ], false);

    expect(detail.watchlist.canEdit).toBe(true);
    expect(detail.listOrder).toEqual({ arranged: true, canChange: false });
    expect(detail.items.map((entry) => entry.listPlace)).toEqual([
      { placedAt: PLACED_AT, position: 3, roughly: true },
      null,
    ]);
  });
});

describe('what the order functions accept', () => {
  const placeItem = vi.fn(async () => {});
  const placeLast = vi.fn(async (_list: string, itemIds: string[]) => itemIds.length);
  const repository = createWatchlistRepository({
    placeItemInListOrder: placeItem,
    placeItemsLastInListOrder: placeLast,
  });

  it('reads ids in capitals, as Swift writes them', async () => {
    await placeItemInListOrder({
      afterItemId: id(2).toUpperCase(),
      itemId: id(1).toUpperCase(),
      repository,
      roughly: undefined,
      watchlistId: LIST.toUpperCase(),
    });

    expect(placeItem).toHaveBeenCalledWith({
      afterItemId: id(2), itemId: id(1), roughly: false, watchlistId: LIST,
    });
  });

  it('takes as many ids as a request may hold, and not one more', async () => {
    const place = (count: number) => placeItemsLastInListOrder({
      itemIds: Array.from({ length: count }, () => id(1)), repository, watchlistId: LIST,
    });

    await expect(place(MAX_ITEMS_PLACED_AT_ONCE)).resolves.toBe(MAX_ITEMS_PLACED_AT_ONCE);
    placeLast.mockClear();
    await expect(place(MAX_ITEMS_PLACED_AT_ONCE + 1)).rejects.toBeInstanceOf(WatchlistInputError);
    expect(placeLast).not.toHaveBeenCalled();
  });
});
