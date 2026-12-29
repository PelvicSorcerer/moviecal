import { WatchlistInputError, WatchlistNotFoundError } from './errors';
import { readId } from '../friends/read-id';
import type { ListedWatchlistItem, WatchlistRepository } from './types';

/** The most movies one request can place. */
export const MAX_ITEMS_PLACED_AT_ONCE = 1000;

/**
 * The one rule for showing a list in its own order: the movies someone placed, by
 * place, then the rest, oldest added first. A position is only for comparing.
 */
export function sortByListOrder<T extends Pick<ListedWatchlistItem, 'addedAt' | 'id' | 'listPlace'>>(
  items: readonly T[],
): T[] {
  const compare = <V extends number | string>(left: V, right: V) =>
    (left === right ? 0 : left < right ? -1 : 1);

  return [...items].sort((left, right) => (
    compare(left.listPlace?.position ?? Infinity, right.listPlace?.position ?? Infinity)
    || compare(left.addedAt, right.addedAt)
    || compare(left.id, right.id)
  ));
}

interface ListOrderTarget {
  repository: WatchlistRepository;
  watchlistId: string;
}

function readWatchlistId(value: string): string {
  const id = readId(value);

  if (!id) {
    throw new WatchlistNotFoundError('Watchlist not found.');
  }

  return id;
}

function readItemId(value: string): string {
  const id = readId(value);

  if (!id) {
    throw new WatchlistNotFoundError('Watchlist item not found.');
  }

  return id;
}

/*
 * None of these checks who is asking. The repository acts as the signed-in person,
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
  const watchlistId = readWatchlistId(args.watchlistId);
  const itemId = readItemId(args.itemId);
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
  const watchlistId = readWatchlistId(args.watchlistId);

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

  return args.repository.placeItemsLastInListOrder(watchlistId, itemIds);
}

/** Puts one movie back to not placed. Safe to repeat. */
export async function unplaceItemInListOrder(
  args: ListOrderTarget & { itemId: string },
): Promise<void> {
  await args.repository.unplaceItemInListOrder(
    readWatchlistId(args.watchlistId),
    readItemId(args.itemId),
  );
}

/** Puts every movie back to not placed, for everyone on the list. Safe to repeat. */
export async function clearListOrder(args: ListOrderTarget): Promise<void> {
  await args.repository.clearListOrder(readWatchlistId(args.watchlistId));
}
