'use client';

import { useEffect, useState } from 'react';

import {
  DEFAULT_WATCHLIST_VIEW,
  parseWatchlistView,
  serializeWatchlistView,
  type WatchlistView,
} from '../../lib/watchlist-view';

/** How a list is shown, kept in the page address so it survives a reload. */
export function useWatchlistView() {
  const [view, setView] = useState(DEFAULT_WATCHLIST_VIEW);

  useEffect(() => {
    function readView() {
      setView(parseWatchlistView(new URLSearchParams(window.location.search)));
    }

    readView();
    window.addEventListener('popstate', readView);
    return () => window.removeEventListener('popstate', readView);
  }, []);

  function updateView(nextView: WatchlistView) {
    const url = new URL(window.location.href);
    url.search = serializeWatchlistView(nextView, url.searchParams).toString();
    // Null lets the Next.js router note the new address. Given its own state
    // back, it does not, and its next refresh would restore the old one.
    window.history.replaceState(null, '', url);
    setView(nextView);
  }

  return { updateView, view };
}
