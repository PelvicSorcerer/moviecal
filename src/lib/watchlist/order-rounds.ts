import { addDays } from '../showtimes/dates';
import { toOrderRows, type OrderChange } from './arrange';
import type { ChangeableOrder, ItemInList } from './types';

/**
 * What a round of Help me order suggests or checks. The iPhone app does the same
 * (`OrderRounds.swift`), so both are tested with
 * `ios/MoviecalTests/Watchlist/OrderRoundsExamples.json`.
 */
export const ROUND_SIZE = 5;
const DAYS = 14;

export function shuffle<T>(items: readonly T[]): T[] {
  const shuffled = [...items];

  for (let last = shuffled.length - 1; last > 0; last -= 1) {
    const other = Math.floor(Math.random() * (last + 1));
    [shuffled[last], shuffled[other]] = [shuffled[other], shuffled[last]];
  }

  return shuffled;
}

/**
 * Up to two that are in theaters or out within two weeks, then up to one added in the last
 * two weeks, then any. `shuffled` holds the movies without a place in a random order, which
 * is what makes one round differ from the next.
 */
export function suggestForRound(shuffled: readonly ItemInList[], today: string): ItemInList[] {
  const lastDay = addDays(today, DAYS);
  const firstDay = addDays(today, -DAYS);
  const soon = shuffled.filter(({ movie: { releaseDate, theaterStatus } }) => (
    releaseDate && (releaseDate <= today ? theaterStatus === 'playing' : releaseDate <= lastDay)
  )).slice(0, 2);
  // `addedAt` starts with its day.
  const added = shuffled.filter((item) => item.addedAt >= firstDay && !soon.includes(item)).slice(0, 1);

  return [...new Set([...soon, ...added, ...shuffled])].slice(0, ROUND_SIZE);
}

/** Two movies next to each other in an order, for "Still the right way round?". */
export interface OrderPair {
  /** The same whichever of the two is above. */
  key: string;
  lower: ItemInList;
  /** The upper one's place on screen, from 1. */
  number: number;
  upper: ItemInList;
}

/** The neighbours that weren't checked yet, by their keys. */
export function pairsToCheck(placed: readonly ItemInList[], checked: readonly string[]): OrderPair[] {
  return placed.slice(1)
    .map((lower, index) => ({
      key: [placed[index].id, lower.id].sort().join(' '), lower, number: index + 1, upper: placed[index],
    }))
    .filter(({ key }) => !checked.includes(key));
}

/**
 * Close calls first: a movie placed roughly, with the one above it. Then the pair that was
 * left alone longest, which starts when the later of the two was placed.
 */
export function nextPairToCheck(
  placed: readonly ItemInList[],
  order: ChangeableOrder,
  checked: readonly string[],
): OrderPair | null {
  const rank = ({ lower, number, upper }: OrderPair) => {
    const [above, below] = [upper, lower].map((item) => (order === 'own' ? item.ownPlace : item.listPlace));
    const [older, newer] = [above, below]
      .map((place) => (place?.placedAt ? Date.parse(place.placedAt) : 0))
      .sort((left, right) => left - right);

    return [below?.roughly ? 0 : above?.roughly ? 1 : 2, newer, older, number];
  };
  const [first] = pairsToCheck(placed, checked)
    .map((pair) => ({ pair, rank: rank(pair) }))
    .sort((left, right) => (
      left.rank.map((value, index) => value - right.rank[index]).find((difference) => difference !== 0) ?? 0
    ));

  return first?.pair ?? null;
}

/**
 * Saves both movies again, in the same spots or in each other's. That renews when they were
 * placed and ends "roughly". `items` is the whole list, because a movie hidden as watched
 * keeps its place too.
 */
export function changesForPair(
  { lower, upper }: OrderPair,
  isSwap: boolean,
  items: readonly ItemInList[],
  order: ChangeableOrder,
): OrderChange[] {
  const ids = toOrderRows(items, order).placed.map((item) => item.id);
  const top = ids.indexOf(upper.id);
  const bottom = ids.indexOf(lower.id);

  if (top === -1 || bottom < top) return [];

  const above = ids[top - 1] ?? null;
  const between = ids[bottom - 1];
  const place = (itemId: string, afterItemId: string | null): OrderChange => (
    { afterItemId, itemId, kind: 'place', roughly: false }
  );

  return isSwap
    ? [place(lower.id, above), place(upper.id, between === upper.id ? lower.id : between)]
    : [place(upper.id, above), place(lower.id, between)];
}
