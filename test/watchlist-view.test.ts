import { describe, expect, it } from 'vitest';

import {
  countLeftTheaters,
  DEFAULT_WATCHLIST_VIEW,
  parseWatchlistView,
  selectWatchlistItems,
  serializeWatchlistView,
  WATCHLIST_FILTERS,
  WATCHLIST_SHOWS,
  WATCHLIST_SORTS,
} from '../src/lib/watchlist-view';
import { buildWatchlistItem, buildWatchlistMovie } from './support';

const today = '2026-06-20';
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

  describe('movies that have left theaters', () => {
    const released = (id: string, releaseDate: string) => buildWatchlistItem({
      id, movie: buildWatchlistMovie(undefined, { releaseDate }),
    });
    // 45 days before 2026-06-20 is 2026-05-06.
    const list = [...items, released('day-45', '2026-05-06'), released('day-46', '2026-05-05'), released('old', '1999-03-31')];

    it('leaves them out of soonest first, keeping day 45, upcoming and undated movies', () => {
      expect(selectWatchlistItems(list, { sort: 'release-soonest', filter: 'all' }, today)
        .map((item) => item.id)).toEqual(['day-45', 'past', 'today', 'future', 'unknown']);
    });

    it.each(WATCHLIST_SORTS.filter((sort) => sort !== 'release-soonest'))('keeps them for %s', (sort) => {
      expect(selectWatchlistItems(list, { sort, filter: 'all' }, today)).toHaveLength(list.length);
      expect(countLeftTheaters(list, { sort, filter: 'all' }, today)).toBe(0);
    });

    it.each([['all', 2], ['released', 2], ['upcoming', 0]] as const)(
      'counts only the ones the %s filter would have shown',
      (filter, expected) => {
        expect(countLeftTheaters(list, { sort: 'release-soonest', filter }, today)).toBe(expected);
      },
    );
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
