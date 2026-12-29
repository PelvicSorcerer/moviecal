'use client';

import { useEffect, useEffectEvent, useRef, useState } from 'react';

import {
  DEFAULT_WATCHLIST_VIEW,
  openingSort,
  parseWatchlistView,
  serializeWatchlistView,
  type WatchlistView,
} from '../../lib/watchlist-view';

/** How a list is shown, kept in the page address so it survives a reload. */
export function useWatchlistView({
  canArrange,
  isArranged,
}: {
  /** Whether this person can change the list's order. */
  canArrange: boolean;
  /** Whether the list has an order of its own now. */
  isArranged: boolean;
}) {
  const defaultSort = openingSort(isArranged);
  /** Null until the address has been read, which only the browser can do. */
  const [chosen, setChosen] = useState<WatchlistView | null>(null);
  const [wantsToArrange, setWantsToArrange] = useState(false);
  const pagePath = useRef<string | null>(null);

  const { filter, show, sort } = chosen ?? { ...DEFAULT_WATCHLIST_VIEW, sort: defaultSort };
  const isArranging = wantsToArrange && canArrange
    && show === 'to-watch' && filter === 'all' && sort === 'custom';
  // Without a placed movie there is no order to show, except while making one.
  const view: WatchlistView = {
    filter,
    show,
    sort: sort === 'custom' && !isArranged && !isArranging ? DEFAULT_WATCHLIST_VIEW.sort : sort,
  };

  const readView = useEffectEvent(() => {
    setChosen(parseWatchlistView(new URLSearchParams(window.location.search), defaultSort));
    setWantsToArrange(false);
  });

  useEffect(() => {
    const onPopState = () => readView();

    pagePath.current = window.location.pathname;
    readView();
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // What the address may leave out changes when the list gets or loses its order.
  useEffect(() => {
    // Going Back shows the other page's address before this page is gone.
    if (!chosen || window.location.pathname !== pagePath.current) return;

    const url = new URL(window.location.href);
    const search = serializeWatchlistView(
      { filter: view.filter, show: view.show, sort: view.sort },
      url.searchParams,
      defaultSort,
    ).toString();

    if (search === url.searchParams.toString()) return;

    url.search = search;
    // Null lets the Next.js router note the new address. Given its own state
    // back, it does not, and its next refresh would restore the old one.
    window.history.replaceState(null, '', url);
  }, [chosen, defaultSort, view.filter, view.show, view.sort]);

  function startArranging() {
    setChosen({ filter: 'all', show: 'to-watch', sort: 'custom' });
    setWantsToArrange(true);
  }

  return {
    isArranging,
    /** The address of the list as it is shown now, without its path. */
    query: serializeWatchlistView(view, undefined, defaultSort).toString(),
    startArranging,
    stopArranging: () => setWantsToArrange(false),
    updateView(nextView: WatchlistView) {
      // Choosing the list's own order before anyone has made one starts it.
      if (nextView.sort === 'custom' && view.sort !== 'custom' && !isArranged) {
        startArranging();
        return;
      }

      setChosen(nextView);
      setWantsToArrange(false);
    },
    view,
  };
}
