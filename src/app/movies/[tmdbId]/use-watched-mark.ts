'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';

/** The person's own watched mark for one movie. */
export function useWatchedMark(savedWatchedAt: string | null) {
  const router = useRouter();
  // A change made on this page wins over what the page was loaded with.
  const [change, setChange] = useState<{ watchedAt: string | null } | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);

  /** The mark belongs to the movie, so any list that has it will do. */
  async function setWatched(watched: boolean, item: { itemId: string; watchlistId: string }) {
    if (inFlight.current) {
      return;
    }

    inFlight.current = true;
    setIsSaving(true);
    setError(null);

    try {
      const response = await fetch(
        `/api/watchlist/${encodeURIComponent(item.itemId)}/watched?watchlist_id=${encodeURIComponent(item.watchlistId)}`,
        { method: watched ? 'PUT' : 'DELETE' },
      );

      if (response.ok) {
        const { watchedAt } = (await response.json()) as { watchedAt: string | null };
        setChange({ watchedAt });
        // Otherwise Back and Forward show the pages as they were before.
        router.refresh();
      } else {
        setError(response.status === 404
          ? 'This movie is no longer on that list. Refresh the page to see the latest.'
          : 'We couldn’t save that. Try again.');
      }
    } catch {
      setError('We couldn’t save that. Try again.');
    }

    inFlight.current = false;
    setIsSaving(false);
  }

  return { error, isSaving, setWatched, watchedAt: change ? change.watchedAt : savedWatchedAt };
}
