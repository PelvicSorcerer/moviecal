import { WatchlistInputError, WatchlistNotFoundError } from './errors';
import { readId } from '../friends/read-id';
import type {
  ChangeableOrder,
  ItemInList,
  ListOrderState,
  OrderTarget,
  PeoplesOrder,
  WatchlistRepository,
} from './types';

/** The most movies one request can place. */
export const MAX_ITEMS_PLACED_AT_ONCE = 1000;

/**
 * The one rule for what a list opens on: its own order when it has one, then the
 * person's, then soonest first. Never everyone's order.
 */
export function findOpeningOrder(
  { listOrder, ownOrder }: Record<'listOrder' | 'ownOrder', Pick<ListOrderState, 'arranged'>>,
): 'list' | 'own' | 'soonest' {
  if (listOrder.arranged) return 'list';

  return ownOrder.arranged ? 'own' : 'soonest';
}

/**
 * The one order a new movie is placed in without asking which: the one the list opens
 * on if this person can change it, and otherwise their own if they have one.
 */
export function findPlacingOrder(
  { listOrder, ownOrder }: Record<'listOrder' | 'ownOrder', ListOrderState>,
): ChangeableOrder | null {
  if (listOrder.arranged && listOrder.canChange) return 'list';

  return ownOrder.arranged && ownOrder.canChange ? 'own' : null;
}

/** Which of these lists have an order of their own. */
export async function findArrangedWatchlistIds(args: {
  repository: WatchlistRepository;
  watchlistIds: string[];
}): Promise<string[]> {
  const arranged = await Promise.all(
    args.watchlistIds.map((id) => args.repository.isListArranged(id)),
  );

  return args.watchlistIds.filter((_id, index) => arranged[index]);
}

type Sortable = Pick<ItemInList, 'addedAt' | 'everyonesPlace' | 'id' | 'listPlace' | 'ownPlace'>;

const POSITION_IN: Record<PeoplesOrder, (item: Sortable) => number | null | undefined> = {
  everyones: (item) => item.everyonesPlace,
  list: (item) => item.listPlace?.position,
  own: (item) => item.ownPlace?.position,
};

/** Whether the movie has a place in that order. In everyone's, whether anyone placed it. */
export function isPlacedIn(item: Sortable, order: PeoplesOrder): boolean {
  return typeof POSITION_IN[order](item) === 'number';
}

/**
 * The one rule for showing any of the orders: the movies that have a place in it, by
 * place, then the rest, oldest added first. A position is only for comparing.
 */
export function sortByOrder<T extends Sortable>(items: readonly T[], order: PeoplesOrder): T[] {
  const positionOf = POSITION_IN[order];
  const compare = <V extends number | string>(left: V, right: V) =>
    (left === right ? 0 : left < right ? -1 : 1);

  return [...items].sort((left, right) => (
    compare(positionOf(left) ?? Infinity, positionOf(right) ?? Infinity)
    || compare(left.addedAt, right.addedAt)
    || compare(left.id, right.id)
  ));
}

export const sortByListOrder = <T extends Sortable>(items: readonly T[]): T[] => sortByOrder(items, 'list');

export const sortByOwnOrder = <T extends Sortable>(items: readonly T[]): T[] => sortByOrder(items, 'own');

export const sortByEveryonesOrder = <T extends Sortable>(items: readonly T[]): T[] => sortByOrder(items, 'everyones');

interface ListOrderTarget extends OrderTarget {
  repository: WatchlistRepository;
}

function readPathId(value: string, thing: 'Watchlist' | 'Watchlist item'): string {
  const id = readId(value);

  if (!id) {
    throw new WatchlistNotFoundError(`${thing} not found.`);
  }

  return id;
}

/*
 * Each changes only the order it is given. None checks who is asking. The repository acts as the signed-in person,
 * and the database decides whether they can change the order.
 */

/** Puts one movie right after another placed one, or at the top when `afterItemId` is null. */
export async function placeItemInListOrder(args: ListOrderTarget & {
  /** Unchecked. It has to be sent, so that a client that lost it doesn't move the movie to the top. */
  afterItemId: unknown;
  itemId: string;
  /** Unchecked. Whether it was a close call. Leaving it out means no. */
  roughly: unknown;
}): Promise<void> {
  const watchlistId = readPathId(args.watchlistId, 'Watchlist');
  const itemId = readPathId(args.itemId, 'Watchlist item');
  const afterItemId = args.afterItemId === null ? null : readId(args.afterItemId);

  if (afterItemId === null && args.afterItemId !== null) {
    throw new WatchlistInputError('afterItemId must be the id of an item, or null for the top.');
  }

  if (afterItemId === itemId) {
    throw new WatchlistInputError('A movie can’t go after itself.');
  }

  if (args.roughly !== undefined && typeof args.roughly !== 'boolean') {
    throw new WatchlistInputError('roughly must be true or false.');
  }

  await args.repository.placeItemInListOrder({
    afterItemId,
    itemId,
    order: args.order,
    roughly: args.roughly ?? false,
    watchlistId,
  });
}

/**
 * Places movies after the last placed one, in the order given, and returns how many.
 * Skips repeats, ids that aren't on the list and movies that already have a place.
 */
export async function placeItemsLastInListOrder(args: ListOrderTarget & {
  /** Unchecked. */
  itemIds: unknown;
}): Promise<number> {
  const watchlistId = readPathId(args.watchlistId, 'Watchlist');

  if (!Array.isArray(args.itemIds) || args.itemIds.length > MAX_ITEMS_PLACED_AT_ONCE) {
    throw new WatchlistInputError(
      `itemIds must be a list of at most ${MAX_ITEMS_PLACED_AT_ONCE} item ids.`,
    );
  }

  const itemIds = args.itemIds.map((value: unknown) => {
    const id = readId(value);

    if (!id) {
      throw new WatchlistInputError('Every entry of itemIds must be the id of an item.');
    }

    return id;
  });

  return args.repository.placeItemsLastInListOrder({ itemIds, order: args.order, watchlistId });
}

/** Puts one movie back to not placed. Safe to repeat. */
export async function unplaceItemInListOrder(
  args: ListOrderTarget & { itemId: string },
): Promise<void> {
  await args.repository.unplaceItemInListOrder({
    order: args.order,
    watchlistId: readPathId(args.watchlistId, 'Watchlist'),
    itemId: readPathId(args.itemId, 'Watchlist item'),
  });
}

/**
 * Puts every movie back to not placed, for everyone on the list when it is the list's
 * own order. Safe to repeat.
 */
export async function clearListOrder(args: ListOrderTarget): Promise<void> {
  await args.repository.clearListOrder({
    order: args.order,
    watchlistId: readPathId(args.watchlistId, 'Watchlist'),
  });
}

/**
 * Sets the owner's choice: whether only they can change the list's own order, or
 * everyone who can edit the list. For the owner of a shared list. Safe to repeat, and
 * the order stays as it is.
 */
export async function setListOrderOwnerOnly(args: {
  /** Unchecked. */
  onlyOwnerCanChange: unknown;
  repository: WatchlistRepository;
  watchlistId: string;
}): Promise<void> {
  const watchlistId = readPathId(args.watchlistId, 'Watchlist');

  if (typeof args.onlyOwnerCanChange !== 'boolean') {
    throw new WatchlistInputError('onlyOwnerCanChange must be true or false.');
  }

  await args.repository.setListOrderOwnerOnly({ onlyOwner: args.onlyOwnerCanChange, watchlistId });
}
