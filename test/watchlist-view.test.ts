import { describe, expect, it } from 'vitest';

import type { TheaterStatus } from '../src/lib/showtimes/shared';
import {
  DEFAULT_WATCHLIST_VIEW,
  openingSort,
  parseWatchlistView,
  selectWatchlistItems,
  serializeWatchlistView,
  WATCHLIST_FILTERS,
  WATCHLIST_SHOWS,
  WATCHLIST_SORTS,
  type OrderStates,
} from '../src/lib/watchlist-view';
import { buildWatchlistItem, buildWatchlistMovie } from './support';

const today = '2026-06-20';

/** The orders that exist, and the ones the person can change. */
function orders(arranged: string, canChange: string): OrderStates {
  const state = (name: string) => ({ arranged: arranged.includes(name), canChange: canChange.includes(name) });

  return { everyones: state('everyones'), list: state('list'), own: state('own') };
}

const items = [
  buildWatchlistItem({
    id: 'future', addedAt: '2026-06-19T12:00:00.000Z',
    movie: buildWatchlistMovie(undefined, { title: 'Bravo', releaseDate: '2026-06-21' }),
  }),
  buildWatchlistItem({
    id: 'past', addedAt: '2026-06-18T12:00:00.000Z',
    movie: buildWatchlistMovie(undefined, { title: 'Charlie', releaseDate: '2026-06-19' }),
  }),
  buildWatchlistItem({
    id: 'today', addedAt: '2026-06-20T12:00:00.000Z',
    movie: buildWatchlistMovie(undefined, { title: 'Alpha', releaseDate: today }),
  }),
  buildWatchlistItem({
    id: 'unknown', addedAt: '2026-06-17T12:00:00.000Z',
    movie: buildWatchlistMovie(undefined, { title: 'Delta', releaseDate: null }),
  }),
];

describe('watchlist view', () => {
  it.each([
    ['added-newest', ['today', 'future', 'past', 'unknown']],
    ['added-oldest', ['unknown', 'past', 'future', 'today']],
    ['release-soonest', ['past', 'today', 'future', 'unknown']],
    ['release-latest', ['future', 'today', 'past', 'unknown']],
    ['title', ['today', 'future', 'past', 'unknown']],
  ] as const)('orders by %s without mutating input', (sort, expected) => {
    const original = [...items];
    expect(selectWatchlistItems(items, { sort, filter: 'all' }, today).map((item) => item.id))
      .toEqual(expected);
    expect(items).toEqual(original);
  });

  it.each([
    ['all', ['today', 'future', 'past', 'unknown']],
    ['upcoming', ['future']],
    ['released', ['today', 'past']],
  ] as const)('filters %s at the injected UTC date', (filter, expected) => {
    expect(selectWatchlistItems(items, { sort: 'added-newest', filter }, today).map((item) => item.id))
      .toEqual(expected);
  });

  it('puts placed movies first in custom order, and the rest by when they were added', () => {
    const arranged = items.map((item) => ({
      ...item,
      listPlace: { future: { position: 7 }, unknown: { position: 3 } }[item.id] ?? null,
    }));
    const shown = (filter: 'all' | 'released') =>
      selectWatchlistItems(arranged, { sort: 'custom', filter }, today).map((item) => item.id);

    expect(shown('all')).toEqual(['unknown', 'future', 'past', 'today']);
    expect(shown('released')).toEqual(['past', 'today']);
  });

  it('sorts by each person’s own order and by everyone’s, apart from the list’s', () => {
    const arranged = items.map((item) => ({
      ...item,
      everyonesPlace: { past: 1, today: 2 }[item.id] ?? null,
      listPlace: { unknown: { position: 1 } }[item.id] ?? null,
      ownPlace: { today: { position: 4 }, future: { position: 9 } }[item.id] ?? null,
    }));
    const shown = (sort: 'everyones' | 'own') =>
      selectWatchlistItems(arranged, { sort, filter: 'all' }, today).map((item) => item.id).slice(0, 2);

    expect(shown('own')).toEqual(['today', 'future']);
    expect(shown('everyones')).toEqual(['past', 'today']);
  });

  it('uses the injected date rather than the system clock', () => {
    expect(selectWatchlistItems(items, { sort: 'title', filter: 'upcoming' }, '2026-06-18'))
      .toHaveLength(3);
    expect(selectWatchlistItems(items, { sort: 'title', filter: 'upcoming' }, '2026-06-21'))
      .toEqual([]);
  });

  it.each(WATCHLIST_SORTS)('breaks equal keys deterministically by item ID for %s', (sort) => {
    const movie = buildWatchlistMovie(undefined, { releaseDate: today });
    const first = buildWatchlistItem({ id: 'first', movie });
    const second = buildWatchlistItem({ id: 'second', movie });
    expect(selectWatchlistItems([second, first], { sort, filter: 'all' }, today))
      .toEqual([first, second]);
    expect(selectWatchlistItems([first, second], { sort, filter: 'all' }, today))
      .toEqual([first, second]);
  });

  it.each(['release-soonest', 'release-latest'] as const)('groups multiple undated movies last for %s', (sort) => {
    const undated = buildWatchlistItem({
      id: 'another-unknown', movie: buildWatchlistMovie(undefined, { releaseDate: null }),
    });
    expect(selectWatchlistItems([items[3], undated, items[0]], { sort, filter: 'all' }, today)
      .map((item) => item.id)).toEqual(['future', 'another-unknown', 'unknown']);
  });

  it('puts movies that are out but not found near home below what is coming, most recent first', () => {
    const movie = (id: string, releaseDate: string | null, status: 'yes' | 'no' | 'unknown', theaterStatus: TheaterStatus) =>
      buildWatchlistItem({
        id, movie: buildWatchlistMovie(undefined, { nearHome: { checkedOn: null, status }, releaseDate, theaterStatus }),
      });
    const list = [
      movie('left', '2026-06-01', 'unknown', 'left'),
      movie('scrooged', '1988-11-22', 'no', 'playing'),
      // Its title is playing, but the source doesn't say which movie that is.
      movie('labyrinth', '1986-06-27', 'no', 'unknown'),
      movie('today-elsewhere', today, 'no', 'playing'),
      movie('advance-sales', '2026-06-21', 'no', 'playing'),
      movie('nearby', '2026-05-01', 'yes', 'playing'),
      movie('not-known', '2020-01-01', 'unknown', 'playing'),
      movie('undated', null, 'unknown', 'upcoming'),
    ];
    const shown = (sort: 'release-latest' | 'release-soonest') =>
      selectWatchlistItems(list, { sort, filter: 'all' }, today).map((item) => item.id);

    expect(shown('release-soonest')).toEqual([
      'not-known', 'nearby', 'advance-sales', 'undated', 'today-elsewhere', 'scrooged', 'labyrinth', 'left',
    ]);
    expect(shown('release-latest').slice(0, 3)).toEqual(['advance-sales', 'today-elsewhere', 'left']);
  });

  describe('movies that have left theaters', () => {
    const released = (id: string, releaseDate: string, theaterStatus: TheaterStatus) => buildWatchlistItem({
      id, movie: buildWatchlistMovie(undefined, { releaseDate, theaterStatus }),
    });
    const list = [
      ...items,
      // Ebenezer: still playing after 47 days.
      released('playing', '2026-05-04', 'playing'),
      released('unknown-old', '2020-01-01', 'unknown'),
      released('streaming', '2026-06-01', 'left'),
      released('old', '1999-03-31', 'left'),
    ];

    it('puts only them last in soonest first, most recent first, whatever the others’ age', () => {
      expect(selectWatchlistItems(list, { sort: 'release-soonest', filter: 'all' }, today)
        .map((item) => item.id))
        .toEqual(['unknown-old', 'playing', 'past', 'today', 'future', 'unknown', 'streaming', 'old']);
    });

    it.each([
      ['released', ['unknown-old', 'playing', 'past', 'today', 'streaming', 'old']],
      ['upcoming', ['future']],
    ] as const)('keeps that order under the %s filter', (filter, expected) => {
      expect(selectWatchlistItems(list, { sort: 'release-soonest', filter }, today)
        .map((item) => item.id)).toEqual(expected);
    });

    it('does not move them for latest first', () => {
      expect(selectWatchlistItems(list, { sort: 'release-latest', filter: 'all' }, today)
        .map((item) => item.id))
        .toEqual(['future', 'today', 'past', 'streaming', 'playing', 'unknown-old', 'old', 'unknown']);
    });
  });

  it('sorts titles alphabetically without case sensitivity', () => {
    const lower = buildWatchlistItem({
      id: 'lower', movie: buildWatchlistMovie(undefined, { title: 'alpha' }),
    });
    expect(selectWatchlistItems([items[0], lower], { sort: 'title', filter: 'all' }, today))
      .toEqual([lower, items[0]]);
  });

  it('handles an empty watchlist', () => {
    expect(selectWatchlistItems([], DEFAULT_WATCHLIST_VIEW, today)).toEqual([]);
  });
});

describe('watchlist URL state', () => {
  it('opens on soonest first and keeps newest first in the address', () => {
    expect(parseWatchlistView(new URLSearchParams()).sort).toBe('release-soonest');
    expect(serializeWatchlistView({ ...DEFAULT_WATCHLIST_VIEW, sort: 'added-newest' }).toString())
      .toBe('sort=added-newest');
  });

  it('opens an arranged list on its order, and keeps any other sort in the address', () => {
    const sort = openingSort(orders('list own', ''));
    const read = (query: string) => parseWatchlistView(new URLSearchParams(query), sort).sort;
    const write = (view: Partial<typeof DEFAULT_WATCHLIST_VIEW>) =>
      serializeWatchlistView({ ...DEFAULT_WATCHLIST_VIEW, ...view }, undefined, sort).toString();

    expect(openingSort(orders('own everyones', ''))).toBe('own');
    expect(openingSort(orders('everyones', ''))).toBe('release-soonest');
    expect(['', 'sort=bad', 'sort=release-soonest', 'sort=title'].map(read))
      .toEqual(['custom', 'custom', 'release-soonest', 'title']);
    expect(write({ sort: 'custom' })).toBe('');
    expect(write({ sort: 'release-soonest' })).toBe('sort=release-soonest');
  });

  it.each(['', 'sort=invalid&filter=invalid', 'sort=&filter=', 'sort=TITLE&filter=ALL'])
    ('falls back to defaults for %s', (query) => {
      expect(parseWatchlistView(new URLSearchParams(query))).toEqual(DEFAULT_WATCHLIST_VIEW);
    });

  it('validates each parameter independently', () => {
    expect(parseWatchlistView(new URLSearchParams('sort=title&filter=bad')))
      .toEqual({ show: 'to-watch', sort: 'title', filter: 'all' });
    expect(parseWatchlistView(new URLSearchParams('sort=bad&filter=released')))
      .toEqual({ show: 'to-watch', sort: 'release-soonest', filter: 'released' });
    expect(parseWatchlistView(new URLSearchParams('show=watched&sort=bad')))
      .toEqual({ show: 'watched', sort: 'release-soonest', filter: 'all' });
  });

  it.each(WATCHLIST_SORTS)('round-trips every filter with %s', (sort) => {
    for (const show of WATCHLIST_SHOWS) {
      for (const filter of WATCHLIST_FILTERS) {
        const view = { show, sort, filter };
        expect(parseWatchlistView(serializeWatchlistView(view))).toEqual(view);
      }
    }
  });

  it('omits defaults and preserves unrelated parameters without mutating the source', () => {
    const source = new URLSearchParams('sort=bad&filter=upcoming&other=keep');
    expect(serializeWatchlistView(DEFAULT_WATCHLIST_VIEW, source).toString()).toBe('other=keep');
    expect(source.toString()).toBe('sort=bad&filter=upcoming&other=keep');
    expect(serializeWatchlistView({ show: 'to-watch', sort: 'title', filter: 'released' }, source).toString())
      .toBe('sort=title&filter=released&other=keep');
  });
});
