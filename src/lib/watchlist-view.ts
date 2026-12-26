import type { WatchlistItem } from './watchlist';

export const WATCHLIST_SORTS = [
  'added-newest', 'added-oldest', 'release-soonest', 'release-latest', 'title',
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

export function parseWatchlistView(params: URLSearchParams): WatchlistView {
  const show = params.get('show');
  const sort = params.get('sort');
  const filter = params.get('filter');

  return {
    show: WATCHLIST_SHOWS.find((value) => value === show) ?? DEFAULT_WATCHLIST_VIEW.show,
    sort: WATCHLIST_SORTS.find((value) => value === sort) ?? DEFAULT_WATCHLIST_VIEW.sort,
    filter: WATCHLIST_FILTERS.find((value) => value === filter) ?? DEFAULT_WATCHLIST_VIEW.filter,
  };
}

export function serializeWatchlistView(
  view: WatchlistView,
  currentParams = new URLSearchParams(),
): URLSearchParams {
  const params = new URLSearchParams(currentParams);

  for (const key of ['show', 'sort', 'filter'] as const) {
    if (view[key] === DEFAULT_WATCHLIST_VIEW[key]) {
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

/**
 * How long after its release date a movie is assumed to stay in theaters. TMDb
 * has no end date for a theatrical run, so this is an estimate: 45 days is
 * about the run the big studios commit to.
 */
export const THEATRICAL_RUN_DAYS = 45;

function hasLeftTheaters(item: WatchlistItem, today: string): boolean {
  const cutoff = new Date(`${today}T00:00:00.000Z`);
  cutoff.setUTCDate(cutoff.getUTCDate() - THEATRICAL_RUN_DAYS);

  const { releaseDate } = item.movie;
  return releaseDate !== null && releaseDate < cutoff.toISOString().slice(0, 10);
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

/** How many movies "soonest first" leaves out because they have left theaters. */
export function countLeftTheaters(
  items: readonly WatchlistItem[],
  view: Pick<WatchlistView, 'filter' | 'sort'>,
  today: string,
): number {
  if (view.sort !== 'release-soonest') return 0;
  return items.filter((item) => (
    matchesFilter(item, view.filter, today) && hasLeftTheaters(item, today)
  )).length;
}

export function selectWatchlistItems(
  items: readonly WatchlistItem[],
  view: Pick<WatchlistView, 'filter' | 'sort'>,
  today: string,
): WatchlistItem[] {
  return items.filter((item) => (
    matchesFilter(item, view.filter, today)
    && !(view.sort === 'release-soonest' && hasLeftTheaters(item, today))
  )).sort((left, right) => {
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

        if (!leftDate && rightDate) return 1;
        if (leftDate && !rightDate) return -1;
        comparison = compareText(leftDate ?? '', rightDate ?? '');
        if (view.sort === 'release-latest') comparison *= -1;
        break;
      }
    }

    return comparison || compareText(left.id, right.id);
  });
}
