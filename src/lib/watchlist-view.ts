import type { ChangeableOrder, ItemInList, ListOrderState, PeoplesOrder, WatchlistItem } from './watchlist';
import { findOpeningOrder, sortByOrder } from './watchlist/list-order';

export const WATCHLIST_SORTS = [
  'custom', 'own', 'everyones', 'added-newest', 'added-oldest', 'release-soonest', 'release-latest', 'title',
] as const;
export const WATCHLIST_FILTERS = ['all', 'upcoming', 'released'] as const;

export const WATCHLIST_SHOWS = ['to-watch', 'watched'] as const;

export type WatchlistShow = typeof WATCHLIST_SHOWS[number];

export interface WatchlistView {
  show: WatchlistShow;
  sort: typeof WATCHLIST_SORTS[number];
  filter: typeof WATCHLIST_FILTERS[number];
}

export const DEFAULT_WATCHLIST_VIEW: WatchlistView = {
  show: 'to-watch',
  sort: 'release-soonest',
  filter: 'all',
};

/** The sort that shows each of the orders people make. */
export const SORT_FOR_ORDER = {
  everyones: 'everyones',
  list: 'custom',
  own: 'own',
} as const satisfies Record<PeoplesOrder, WatchlistView['sort']>;

export function orderShownBy(sort: WatchlistView['sort']): PeoplesOrder | null {
  return (['list', 'own', 'everyones'] as const).find((order) => SORT_FOR_ORDER[order] === sort) ?? null;
}

/** Which orders a list has now, and which of them this person can change. */
export type OrderStates = Record<PeoplesOrder, ListOrderState>;

/** What a list opens on when the address names no sort. */
export function openingSort({ list, own }: Pick<OrderStates, ChangeableOrder>): WatchlistView['sort'] {
  const order = findOpeningOrder({ listOrder: list, ownOrder: own });

  return order === 'soonest' ? DEFAULT_WATCHLIST_VIEW.sort : SORT_FOR_ORDER[order];
}

/**
 * The orders in the sort menu: the ones that exist. Where only the list's own is
 * possible, choosing it is also how it is started.
 */
export function offeredOrders(orders: OrderStates): PeoplesOrder[] {
  return (['list', 'own', 'everyones'] as const).filter((order) => (
    orders[order].arranged || (order === 'list' && orders.list.canChange && !orders.own.canChange)
  ));
}

/**
 * The orders a person can choose from when they start one on a shared list. None when
 * they have all been started, since each can then be changed where it is shown.
 */
export function ordersToStart(orders: OrderStates): ChangeableOrder[] {
  const changeable = (['list', 'own'] as const).filter((order) => orders[order].canChange);

  return orders.own.canChange && changeable.some((order) => !orders[order].arranged) ? changeable : [];
}

export function parseWatchlistView(
  params: URLSearchParams,
  defaultSort = DEFAULT_WATCHLIST_VIEW.sort,
): WatchlistView {
  const show = params.get('show');
  const sort = params.get('sort');
  const filter = params.get('filter');

  return {
    show: WATCHLIST_SHOWS.find((value) => value === show) ?? DEFAULT_WATCHLIST_VIEW.show,
    sort: WATCHLIST_SORTS.find((value) => value === sort) ?? defaultSort,
    filter: WATCHLIST_FILTERS.find((value) => value === filter) ?? DEFAULT_WATCHLIST_VIEW.filter,
  };
}

export function serializeWatchlistView(
  view: WatchlistView,
  currentParams = new URLSearchParams(),
  defaultSort = DEFAULT_WATCHLIST_VIEW.sort,
): URLSearchParams {
  const params = new URLSearchParams(currentParams);
  const defaults = { ...DEFAULT_WATCHLIST_VIEW, sort: defaultSort };

  for (const key of ['show', 'sort', 'filter'] as const) {
    if (view[key] === defaults[key]) {
      params.delete(key);
    } else {
      params.set(key, view[key]);
    }
  }

  return params;
}

function compareText(left: string, right: string): number {
  return left === right ? 0 : left < right ? -1 : 1;
}

export function hasLeftTheaters({ movie }: Pick<WatchlistItem, 'movie'>): boolean {
  return movie.theaterStatus === 'left';
}

function matchesFilter(
  item: WatchlistItem,
  filter: WatchlistView['filter'],
  today: string,
): boolean {
  const { releaseDate } = item.movie;

  if (filter === 'all') return true;
  if (!releaseDate) return false;
  return filter === 'upcoming' ? releaseDate > today : releaseDate <= today;
}

/**
 * Sorts and filters a list. The orders people make have the movies without a place
 * last. "Soonest first" ends with the movies that have left theaters, most recent first, below the ones with no release date.
 */
export function selectWatchlistItems<T extends ItemInList>(
  items: readonly T[],
  view: Pick<WatchlistView, 'filter' | 'sort'>,
  today: string,
): T[] {
  const matching = items.filter((item) => matchesFilter(item, view.filter, today));

  const order = orderShownBy(view.sort);

  if (order) return sortByOrder(matching, order);

  return matching.sort((left, right) => {
    let comparison = 0;

    switch (view.sort) {
      case 'added-newest':
        comparison = compareText(right.addedAt, left.addedAt);
        break;
      case 'added-oldest':
        comparison = compareText(left.addedAt, right.addedAt);
        break;
      case 'title':
        comparison = left.movie.title.localeCompare(right.movie.title, 'en', { sensitivity: 'base' });
        break;
      case 'release-soonest':
      case 'release-latest': {
        const leftDate = left.movie.releaseDate;
        const rightDate = right.movie.releaseDate;
        let latestFirst = view.sort === 'release-latest';

        if (view.sort === 'release-soonest') {
          const leftIsOver = hasLeftTheaters(left);

          if (leftIsOver !== hasLeftTheaters(right)) return leftIsOver ? 1 : -1;
          latestFirst = leftIsOver;
        }

        if (!leftDate && rightDate) return 1;
        if (leftDate && !rightDate) return -1;
        comparison = compareText(leftDate ?? '', rightDate ?? '');
        if (latestFirst) comparison *= -1;
        break;
      }
    }

    return comparison || compareText(left.id, right.id);
  });
}
