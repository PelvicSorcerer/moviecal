'use client';

import { useRef, useState } from 'react';

import type { ChangeableOrder, ItemInList, ListToPlaceIn } from '../../lib/watchlist';
import { toOrderRows } from '../../lib/watchlist/arrange';
import { findPlacingOrder } from '../../lib/watchlist/list-order';
import type { MovieListChange } from './use-movie-lists';

/** A movie that was just added, and waits below the ones that have a place. */
export interface PlacingOffer {
  item: ItemInList;
  list: ListToPlaceIn;
  order: ChangeableOrder;
}

/** With one movie in the order there is little to ask about. */
const FEWEST_PLACED = 2;

/** The list as it is now, or null when it can't be read. */
export async function readListToPlaceIn(watchlistId: string): Promise<ListToPlaceIn | null> {
  try {
    const response = await fetch(
      `/api/watchlist/order?watchlist_id=${encodeURIComponent(watchlistId)}`, { cache: 'no-store' },
    );

    return response.ok ? (await response.json()) as ListToPlaceIn : null;
  } catch {
    return null;
  }
}

/** Null when there is no order to place it in, or too little in it to ask about. */
export function findPlacingOffer(itemId: string, list: ListToPlaceIn): PlacingOffer | null {
  const order = findPlacingOrder(list);
  if (!order) return null;

  const { placed, waiting } = toOrderRows(list.items, order);
  const item = waiting.find(({ id }) => id === itemId);

  return item && placed.length >= FEWEST_PLACED ? { item, list, order } : null;
}

/** Offers to place the last movie that was added, if it was added to one list only. */
export function usePlacingOffer() {
  const [offer, setOffer] = useState<PlacingOffer | null>(null);
  /** The add that the offer is for, also while its list is being read. */
  const latest = useRef<MovieListChange | null>(null);
  /** The lists each movie was added to since the last search. */
  const addedTo = useRef(new Map<number, Set<string>>());

  function close() {
    latest.current = null;
    setOffer(null);
  }

  return {
    close,
    offer,
    async onListChange(change: MovieListChange) {
      const { addedItemId, tmdbId, watchlist } = change;
      const lists = addedTo.current.get(tmdbId) ?? new Set();

      if (!addedItemId) {
        lists.delete(watchlist.id);
        if (latest.current?.tmdbId === tmdbId && latest.current.watchlist.id === watchlist.id) close();
        return;
      }

      addedTo.current.set(tmdbId, lists.add(watchlist.id));
      close();
      if (lists.size > 1) return;

      latest.current = change;
      const list = await readListToPlaceIn(watchlist.id);
      if (list && latest.current === change) setOffer(findPlacingOffer(addedItemId, list));
    },
    /** For a new search. */
    startOver() {
      addedTo.current.clear();
      close();
    },
  };
}
