import { describe, expect, it } from 'vitest';

import {
  applyOrderChange,
  changeForDrop,
  changeForStep,
  changePlacedIds,
  describeOrderChange,
  toOrderRows,
  type OrderChange,
} from '../src/lib/watchlist/arrange';
import { buildWatchlistItem, buildWatchlistMovie } from './support';

/** Placed: a, b, c. Waiting: x, y, oldest added first. */
const items = ['y', 'c', 'x', 'a', 'b'].map((id) => ({
  ...buildWatchlistItem({
    addedAt: `2026-12-0${id === 'y' ? 2 : 1}T00:00:00.000Z`,
    id,
    movie: buildWatchlistMovie(undefined, { title: id.toUpperCase() }),
  }),
  listPlace: { a: { position: 10 }, b: { position: 20 }, c: { position: 30 } }[id] ?? null,
}));
const rows = toOrderRows(items, 'list');
const place = (itemId: string, afterItemId: string | null): OrderChange => ({ afterItemId, itemId, kind: 'place' });
const orderAfter = (change: OrderChange) => {
  const { placed, waiting } = toOrderRows(applyOrderChange(items, change, 'list'), 'list');

  return `${placed.map((item) => item.id).join('')}|${waiting.map((item) => item.id).join('')}`;
};

it.each([
  [place('c', null), 'cab|xy'],
  [place('a', 'b'), 'bac|xy'],
  [place('x', 'a'), 'axbc|y'],
  // Next to a movie that has no place, or that isn't on the list.
  [place('a', 'x'), 'abc|xy'],
  [place('gone', 'a'), 'abc|xy'],
  [{ itemId: 'b', kind: 'unplace' }, 'ac|bxy'],
  [{ itemIds: ['y', 'a', 'gone', 'x', 'y'], kind: 'place-last' }, 'abcyx|'],
  [{ kind: 'clear' }, '|abcxy'],
] satisfies Array<[OrderChange, string]>)('applies %j', (change, expected) => {
  expect(orderAfter(change)).toBe(expected);
});

it('changes only the order it is given', () => {
  const changed = applyOrderChange(items, place('x', null), 'own');

  expect(toOrderRows(changed, 'own').placed.map((item) => item.id)).toEqual(['x']);
  expect(changed.map((item) => item.listPlace)).toEqual(items.map((item) => item.listPlace));
  expect(applyOrderChange(changed, { kind: 'clear' }, 'list').map((item) => item.ownPlace))
    .toEqual(changed.map((item) => item.ownPlace));
});

it('makes a move next to a movie on screen, so a hidden one keeps its place', () => {
  // b is hidden as watched: one press moves c past a.
  const shown = toOrderRows(items.filter((item) => item.id !== 'b'), 'list');
  const change = changeForStep(shown, 'c', 'up')!;

  expect(change).toEqual(place('c', null));
  expect(changePlacedIds(['a', 'b', 'c'], change, ['a', 'b', 'c'])).toEqual(['c', 'a', 'b']);
});

describe('the buttons', () => {
  it.each([
    ['a', 'top', null], ['a', 'up', null], ['a', 'down', 'bac|xy'],
    ['b', 'top', 'bac|xy'], ['b', 'up', 'bac|xy'], ['b', 'down', 'acb|xy'],
    ['c', 'top', 'cab|xy'], ['c', 'up', 'acb|xy'], ['c', 'down', 'ab|cxy'],
    ['y', 'top', 'yabc|x'], ['y', 'up', 'abcy|x'], ['y', 'down', null],
  ] as const)('move %s %s', (id, step, expected) => {
    const change = changeForStep(rows, id, step);

    expect(change && orderAfter(change)).toBe(expected);
  });

  it('place the first movie of a list nobody has arranged', () => {
    const fresh = toOrderRows(applyOrderChange(items, { kind: 'clear' }, 'list'), 'list');

    expect(changeForStep(fresh, 'y', 'up')).toEqual(place('y', null));
    expect(changeForStep(fresh, 'y', 'top')).toEqual(place('y', null));
  });
});

describe('dropping a row', () => {
  // The rows are a, b, c, the title, x, y. The number is how many others are above.
  it.each([
    ['a', 0, null], ['a', 1, 'bac|xy'], ['a', 2, 'bca|xy'], ['a', 3, 'bc|axy'], ['a', 5, 'bc|axy'],
    ['c', 0, 'cab|xy'], ['c', 2, null],
    ['x', 0, 'xabc|y'], ['x', 3, 'abcx|y'], ['x', 4, null], ['x', 5, null],
  ] as const)('%s with %i above', (id, destination, expected) => {
    const change = changeForDrop(rows, id, destination);

    expect(change && orderAfter(change)).toBe(expected);
  });

  it('keeps a movie placed at the end when none wait', () => {
    const all = toOrderRows(items.filter((item) => item.listPlace), 'list');

    expect(changeForDrop(all, 'a', 2)).toEqual(place('a', 'c'));
  });
});

it('says where a movie went', () => {
  expect(describeOrderChange(rows, place('c', null))).toBe('Moved C to the top.');
  expect(describeOrderChange(rows, place('c', 'a'))).toBe('Moved C below A.');
  expect(describeOrderChange(rows, place('a', 'c'))).toBe('Moved A to the bottom, below C.');
  expect(describeOrderChange(rows, { itemId: 'a', kind: 'unplace' })).toBe('Moved A to Not placed yet.');
});
