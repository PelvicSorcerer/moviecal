'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

import type { ItemInList, WatchedMovies, WatchlistItem } from '../../lib/watchlist';
import type { WatchlistShow } from '../../lib/watchlist-view';

/** A change made in the view on screen. Its row stays, as a confirmation. */
interface RecentChange {
  watched: boolean;
  watchedAt: string;
}

export interface WatchedMoviesState {
  /** The whole list, watched or not. */
  allItems: ItemInList[];
  /** What just changed for this item, if its row is now a confirmation. */
  changeFor(item: WatchlistItem): 'watched' | 'unwatched' | null;
  counts: Record<WatchlistShow, number>;
  errorFor(item: WatchlistItem): string | null;
  /** True for the row that Undo has just put back, so it can take the focus. */
  isRestored(item: WatchlistItem): boolean;
  isSaving(item: WatchlistItem): boolean;
  /** Items for one view. Watched is ordered by most recently watched. */
  itemsFor(show: WatchlistShow): ItemInList[];
  /** Turns confirmations back into plain rows. Call it when the view changes. */
  settle(): void;
  setWatched(item: WatchlistItem, watched: boolean): Promise<void>;
  watchedAt(item: WatchlistItem): string | null;
}

export function useWatchedMovies({
  initialWatched,
  items,
  watchlistId,
}: {
  initialWatched: WatchedMovies;
  items: ItemInList[];
  /** Null means the person's own list. */
  watchlistId: string | null;
}): WatchedMoviesState {
  const router = useRouter();
  const [watched, setWatchedMovies] = useState(initialWatched);
  const [recent, setRecent] = useState<Record<string, RecentChange>>({});
  const [saving, setSaving] = useState<Record<string, boolean>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [restoredItemId, setRestoredItemId] = useState<string | null>(null);

  // Only the row's first render needs it. Left on, a later filter change could
  // draw the row again and pull the focus away.
  useEffect(() => {
    if (restoredItemId) {
      setRestoredItemId(null);
    }
  }, [restoredItemId]);

  const watchedAt = (item: WatchlistItem) => watched[item.movie.id] ?? null;

  function itemsFor(show: WatchlistShow): ItemInList[] {
    if (show === 'to-watch') {
      return items.filter((item) => !watchedAt(item) || recent[item.id]?.watched);
    }

    const dateOf = (item: WatchlistItem) =>
      Date.parse(watchedAt(item) ?? recent[item.id]?.watchedAt ?? '');

    return items
      .filter((item) => watchedAt(item) || recent[item.id]?.watched === false)
      .sort((left, right) => dateOf(right) - dateOf(left));
  }

  async function setWatched(item: WatchlistItem, nextWatched: boolean) {
    const { id, movie } = item;

    setErrors(({ [id]: _cleared, ...others }) => others);
    setSaving((current) => ({ ...current, [id]: true }));

    try {
      const query = watchlistId ? `?watchlist_id=${encodeURIComponent(watchlistId)}` : '';
      const response = await fetch(`/api/watchlist/${id}/watched${query}`, {
        method: nextWatched ? 'PUT' : 'DELETE',
      });

      if (!response.ok) {
        setErrors((current) => ({
          ...current,
          [id]: response.status === 404
            ? `${movie.title} is no longer on this list. Refresh the page to see the latest.`
            : `We couldn’t save that for ${movie.title}. Try again.`,
        }));
        return;
      }

      const saved = (await response.json()) as { watchedAt: string | null };
      const isUndo = Boolean(recent[id]);

      setWatchedMovies(({ [movie.id]: _previous, ...others }) => (
        saved.watchedAt ? { ...others, [movie.id]: saved.watchedAt } : others
      ));
      setRecent(({ [id]: _previous, ...others }) => (
        isUndo
          ? others
          : {
              ...others,
              [id]: {
                watched: nextWatched,
                watchedAt: saved.watchedAt ?? watched[movie.id] ?? '',
              },
            }
      ));
      setRestoredItemId(isUndo ? id : null);
      // Otherwise Back and Forward show the pages as they were before.
      router.refresh();
    } catch {
      setErrors((current) => ({
        ...current,
        [id]: `We couldn’t save that for ${movie.title}. Try again.`,
      }));
    } finally {
      setSaving((current) => ({ ...current, [id]: false }));
    }
  }

  const watchedCount = items.filter(watchedAt).length;

  return {
    allItems: items,
    changeFor(item) {
      const change = recent[item.id];

      return change ? (change.watched ? 'watched' : 'unwatched') : null;
    },
    counts: { 'to-watch': items.length - watchedCount, watched: watchedCount },
    errorFor: (item) => errors[item.id] ?? null,
    isRestored: (item) => restoredItemId === item.id,
    isSaving: (item) => saving[item.id] ?? false,
    itemsFor,
    settle() {
      setRecent({});
      setErrors({});
      setRestoredItemId(null);
    },
    setWatched,
    watchedAt,
  };
}
