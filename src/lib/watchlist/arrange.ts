import { isPlacedIn, sortByOrder } from './list-order';
import type { ChangeableOrder, ItemInList } from './types';

/**
 * One change to a list's order, or to a person's own. It names the movie to go after, never the whole
 * order, so people who move different movies don't undo each other.
 */
export type OrderChange =
  /** Right after that item, or at the top when there is none. `roughly` says its exact spot wasn't settled. */
  | { afterItemId: string | null; itemId: string; kind: 'place'; roughly?: boolean }
  | { itemId: string; kind: 'unplace' }
  /** Below the last placed movie, in this order. */
  | { itemIds: string[]; kind: 'place-last' }
  | { kind: 'clear' };

/** Where the buttons on a movie send it. */
export type OrderStep = 'top' | 'up' | 'down';

/** The placed items after a change, as the server's own rule for it has them. */
export function changePlacedIds(
  placedIds: readonly string[],
  change: OrderChange,
  idsOnList: readonly string[],
): string[] {
  switch (change.kind) {
    case 'place': {
      const { afterItemId, itemId } = change;

      // The movie to go after is gone, which the server will say too.
      if (!idsOnList.includes(itemId) || itemId === afterItemId
        || (afterItemId !== null && !placedIds.includes(afterItemId))) {
        return [...placedIds];
      }

      const others = placedIds.filter((id) => id !== itemId);
      others.splice(afterItemId === null ? 0 : others.indexOf(afterItemId) + 1, 0, itemId);

      return others;
    }
    case 'unplace':
      return placedIds.filter((id) => id !== change.itemId);
    case 'place-last':
      return [...new Set([...placedIds, ...change.itemIds.filter((id) => idsOnList.includes(id))])];
    case 'clear':
      return [];
  }
}

/**
 * The items after a change to that order, which leaves the other orders alone. Like on the
 * server, only the movies it places get a new time, and are placed roughly or not.
 */
export function applyOrderChange<T extends ItemInList>(
  items: readonly T[],
  change: OrderChange,
  order: ChangeableOrder,
  placedAt = new Date().toISOString(),
): T[] {
  const placedIds = sortByOrder(items, order)
    .filter((item) => isPlacedIn(item, order))
    .map((item) => item.id);
  const positions = new Map(
    changePlacedIds(placedIds, change, items.map((item) => item.id))
      .map((id, position) => [id, position] as const),
  );

  const key = order === 'own' ? 'ownPlace' : 'listPlace';

  return items.map((item) => {
    const position = positions.get(item.id);

    if (position === undefined) return { ...item, [key]: null };

    const isPlacedAgain = change.kind === 'place' && change.itemId === item.id
      && (change.afterItemId === null || positions.has(change.afterItemId));
    const given = { placedAt, roughly: change.kind === 'place' && change.roughly === true };

    return { ...item, [key]: { ...(isPlacedAgain || !item[key] ? given : item[key]), position } };
  });
}

/**
 * The movies on screen in the order being arranged. A move is made next to one of them, so a
 * movie the person has hidden as watched keeps its place among the others.
 */
export interface OrderRows {
  placed: ItemInList[];
  /** Not placed yet. */
  waiting: ItemInList[];
}

export function toOrderRows(shownItems: readonly ItemInList[], order: ChangeableOrder): OrderRows {
  const sorted = sortByOrder(shownItems, order);

  return {
    placed: sorted.filter((item) => isPlacedIn(item, order)),
    waiting: sorted.filter((item) => !isPlacedIn(item, order)),
  };
}

/** What a button does to a movie, or null when it would change nothing. */
export function changeForStep(
  { placed }: OrderRows,
  itemId: string,
  step: OrderStep,
): OrderChange | null {
  const index = placed.findIndex((item) => item.id === itemId);
  const isWaiting = index === -1;
  const placeAfter = (item: ItemInList | undefined): OrderChange => (
    { afterItemId: item?.id ?? null, itemId, kind: 'place' }
  );

  if (step === 'down') {
    if (isWaiting) return null;

    // Down from the last place leads to "Not placed yet".
    return placed[index + 1] ? placeAfter(placed[index + 1]) : { itemId, kind: 'unplace' };
  }

  if (index === 0) return null;
  if (step === 'top') return placeAfter(undefined);

  return placeAfter(placed[isWaiting ? placed.length - 1 : index - 2]);
}

/**
 * What dropping a row does, or null when nothing changes. The rows are the placed
 * movies, the "Not placed yet" title when movies wait, and those movies.
 * `destination` counts the rows above the drop among all the others.
 */
export function changeForDrop(
  { placed, waiting }: OrderRows,
  itemId: string,
  destination: number,
): OrderChange | null {
  const source = placed.findIndex((item) => item.id === itemId);
  const others = placed.filter((item) => item.id !== itemId);

  // Below the title. A movie that waits there stays where it is.
  if (waiting.length > 0 && destination > others.length) {
    return source === -1 ? null : { itemId, kind: 'unplace' };
  }

  if (destination === source) return null;

  return { afterItemId: others[destination - 1]?.id ?? null, itemId, kind: 'place' };
}

/** What a screen reader says once the change is on screen. `rows` are from before it. */
export function describeOrderChange({ placed, waiting }: OrderRows, change: OrderChange): string {
  const titleOf = (id: string) => (
    [...placed, ...waiting].find((item) => item.id === id)?.movie.title ?? 'the movie'
  );

  switch (change.kind) {
    case 'place': {
      const { afterItemId, itemId } = change;
      if (afterItemId === null) return `Moved ${titleOf(itemId)} to the top.`;
      const others = placed.filter((item) => item.id !== itemId);
      const isLast = others[others.length - 1]?.id === afterItemId;

      return `Moved ${titleOf(itemId)} ${isLast ? 'to the bottom, ' : ''}below ${titleOf(afterItemId)}.`;
    }
    case 'unplace':
      return `Moved ${titleOf(change.itemId)} to Not placed yet.`;
    case 'place-last':
      return `Placed ${change.itemIds.length} ${change.itemIds.length === 1 ? 'movie' : 'movies'}.`;
    case 'clear':
      return 'Cleared the order.';
  }
}
