import { expect, it } from 'vitest';

import type { ItemInList, TheaterStatus } from '../src/lib/watchlist';
import { applyOrderChange, toOrderRows } from '../src/lib/watchlist/arrange';
import {
  changesForPair, nextPairToCheck, pairsToCheck, shuffle, suggestForRound,
} from '../src/lib/watchlist/order-rounds';
// The iPhone app is tested with the same ones.
import shared from '../ios/MoviecalTests/Watchlist/OrderRoundsExamples.json';
import { buildWatchlistItem, buildWatchlistMovie } from './support';

const idsOf = (items: readonly ItemInList[]) => items.map((item) => item.id).join('');
const orderOf = (items: readonly ItemInList[]) => idsOf(toOrderRows(items, 'list').placed);

function movie(id: string): ItemInList {
  const { addedAt, releaseDate, theaterStatus } = shared.movies[id as keyof typeof shared.movies] ?? shared.movies.a;

  return buildWatchlistItem({
    addedAt,
    id,
    movie: buildWatchlistMovie(undefined, { releaseDate, theaterStatus: theaterStatus as TheaterStatus }),
  });
}

/** Placed in this order, each at its time in `oldestFirst`. */
const place = (placed: string, oldestFirst = placed, roughly = ''): ItemInList[] => (
  [...placed].map((id, position) => ({
    ...movie(id),
    listPlace: {
      placedAt: `2026-01-0${oldestFirst.indexOf(id) + 1}T00:00:00.000Z`, position, roughly: roughly.includes(id),
    },
  }))
);

it.each(shared.suggestions)('suggests "$suggests" from "$shuffled"', ({ shuffled, suggests }) => {
  expect(idsOf(suggestForRound([...shuffled].map(movie), shared.today))).toBe(suggests);
});

it.each(shared.checks)('checks $asks in "$placed"', ({ answers, asks, oldestFirst, order, placed, roughly }) => {
  let items = place(placed, oldestFirst, roughly);
  let saves = 0;
  const checked: string[] = [];
  const asked = answers.map((answer) => {
    const pair = nextPairToCheck(toOrderRows(items, 'list').placed, 'list', checked)!;
    checked.push(pair.key);

    for (const change of changesForPair(pair, answer === 'swap', items, 'list')) {
      saves += 1;
      items = applyOrderChange(items, change, 'list', new Date(Date.UTC(2026, 1, 1) + saves).toISOString());
    }

    return pair.upper.id + pair.lower.id;
  });

  expect(asked).toEqual(asks);
  expect(orderOf(items)).toBe(order);
});

it('keeps a movie hidden as watched where it is, and passes over a pair that is gone', () => {
  const items = place('eagbf');
  // "g" between them is hidden, and so are "e" and "f" around them.
  const [pair] = pairsToCheck(items.filter((item) => 'ab'.includes(item.id)), []);
  const answer = (isSwap: boolean) => changesForPair(pair, isSwap, items, 'list')
    .reduce((current, change) => applyOrderChange(current, change, 'list'), items);

  expect(orderOf(answer(false))).toBe('eagbf');
  expect(orderOf(answer(true))).toBe('ebgaf');
  expect(changesForPair(pair, true, items.slice(2), 'list')).toEqual([]);
});

it('gives a new time only to the movies a change places', () => {
  const change = { afterItemId: null, itemId: 'b', kind: 'place' } as const;
  const placesAfter = (roughly?: boolean) => (
    applyOrderChange([...place('ab', 'ab', 'ab'), movie('c')], { ...change, roughly }, 'list', 'new')
      .map((item) => item.listPlace)
  );
  const first = { placedAt: '2026-01-01T00:00:00.000Z', position: 1, roughly: true };

  expect(placesAfter()).toEqual([first, { placedAt: 'new', position: 0, roughly: false }, null]);
  expect(placesAfter(true)[1]).toEqual({ placedAt: 'new', position: 0, roughly: true });
  expect(applyOrderChange([...place('a', 'a', 'a'), movie('c')], { itemIds: ['a', 'c'], kind: 'place-last' }, 'list', 'new')
    .map((item) => item.listPlace)).toEqual([{ ...first, position: 0 }, { placedAt: 'new', position: 1, roughly: false }]);
});

it('shuffles without losing any, and not the same way each time', () => {
  const letters = [...'abcdefghijklmnopqrstuvwxyz'];
  const shuffles = Array.from({ length: 5 }, () => shuffle(letters));

  for (const shuffled of shuffles) expect([...shuffled].sort()).toEqual(letters);
  expect(new Set(shuffles.map((shuffled) => shuffled.join(''))).size).toBeGreaterThan(1);
});
