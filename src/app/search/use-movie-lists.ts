'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';

import { RateLimitedError, readRequestError } from '../../lib/api/rate-limit';
import type { SavedMovies, WatchlistSummary } from '../../lib/watchlist';

/** One movie on one list. */
interface Placement {
  /** Null once the movie is off the list. */
  itemId: string | null;
}

/** What changed on this page. The movie is on the list, or off it, by then. */
export interface MovieListChange {
  /** Null when the movie was taken off, or was on the list before. */
  addedItemId: string | null;
  tmdbId: number;
  watchlist: WatchlistSummary;
}

export interface MovieListsState {
  isOnList(tmdbId: number, watchlistId: string): boolean;
  isSaving(tmdbId: number, watchlistId: string): boolean;
  /** The last change that worked, in words, for screen readers. */
  announcement: string;
  /** Why the last change to this movie failed, if it did. */
  errorFor(tmdbId: number): string | null;
  /** The movie's item on that list, or null while it is not on it. */
  itemIdFor(tmdbId: number, watchlistId: string): string | null;
  /** Adds the movie to the list, or takes it off. */
  setOnList(tmdbId: number, watchlist: WatchlistSummary, onList: boolean): Promise<void>;
}

const keyOf = (tmdbId: number, watchlistId: string) => `${tmdbId}:${watchlistId}`;

/** Tracks which lists each movie is on, and saves changes one list at a time. */
export function useMovieLists(
  savedMovies: SavedMovies,
  onChange?: (change: MovieListChange) => void,
): MovieListsState {
  const router = useRouter();
  // Changes made on this page win over what the page was loaded with.
  const [changes, setChanges] = useState<Record<string, Placement>>({});
  const [saving, setSaving] = useState<Record<string, boolean>>({});
  const [errors, setErrors] = useState<Record<number, string>>({});
  const [announcement, setAnnouncement] = useState('');
  const inFlight = useRef(new Set<string>());

  function itemIdFor(tmdbId: number, watchlistId: string): string | null {
    const change = changes[keyOf(tmdbId, watchlistId)];

    return change ? change.itemId : savedMovies[tmdbId]?.[watchlistId] ?? null;
  }

  async function save(
    tmdbId: number,
    watchlistId: string,
    onList: boolean,
  ): Promise<{ isNew: boolean; itemId: string | null }> {
    if (onList) {
      const response = await fetch('/api/watchlist', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ tmdb_id: tmdbId, watchlist_id: watchlistId }),
      });

      if (!response.ok) {
        throw await readRequestError(response);
      }

      const { created, item } = (await response.json()) as { created?: boolean; item: { id: string } };

      return { isNew: created === true, itemId: item.id };
    }

    const itemId = itemIdFor(tmdbId, watchlistId);

    if (itemId) {
      const response = await fetch(
        `/api/watchlist/${encodeURIComponent(itemId)}?watchlist_id=${encodeURIComponent(watchlistId)}`,
        { method: 'DELETE' },
      );

      // 404 means it is already off the list, for example removed by someone else.
      if (!response.ok && response.status !== 404) {
        throw new Error('Could not remove the movie.');
      }
    }

    return { isNew: false, itemId: null };
  }

  async function setOnList(tmdbId: number, watchlist: WatchlistSummary, onList: boolean) {
    const key = keyOf(tmdbId, watchlist.id);

    if (inFlight.current.has(key)) {
      return;
    }

    inFlight.current.add(key);
    setSaving((current) => ({ ...current, [key]: true }));
    setErrors(({ [tmdbId]: _cleared, ...others }) => others);
    setAnnouncement('');

    try {
      const { isNew, itemId } = await save(tmdbId, watchlist.id, onList);

      setChanges((current) => ({ ...current, [key]: { itemId } }));
      setAnnouncement(onList ? `Added to ${watchlist.name}.` : `Removed from ${watchlist.name}.`);
      // Otherwise Back and Forward show the pages as they were before.
      router.refresh();
      onChange?.({ addedItemId: isNew ? itemId : null, tmdbId, watchlist });
    } catch (error) {
      const advice = error instanceof RateLimitedError ? error.message : 'Try again.';

      setErrors((current) => ({
        ...current,
        [tmdbId]: onList
          ? `Could not add this movie to ${watchlist.name}. ${advice}`
          : `Could not remove this movie from ${watchlist.name}. Try again.`,
      }));
    }

    inFlight.current.delete(key);
    setSaving((current) => ({ ...current, [key]: false }));
  }

  return {
    announcement,
    errorFor: (tmdbId) => errors[tmdbId] ?? null,
    isOnList: (tmdbId, watchlistId) => itemIdFor(tmdbId, watchlistId) !== null,
    itemIdFor,
    isSaving: (tmdbId, watchlistId) => saving[keyOf(tmdbId, watchlistId)] ?? false,
    setOnList,
  };
}
