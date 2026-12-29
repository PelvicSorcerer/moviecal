'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

import type { ItemInList } from '../../lib/watchlist';
import { applyOrderChange, type OrderChange } from '../../lib/watchlist/arrange';
import { MAX_ITEMS_PLACED_AT_ONCE } from '../../lib/watchlist/list-order';
import { selectWatchlistItems } from '../../lib/watchlist-view';

type SaveResult = 'forbidden' | 'refused' | 'saved' | 'unreachable';

const ERROR_MESSAGES: Record<Exclude<SaveResult, 'saved'>, string> = {
  forbidden: 'You can’t change this list’s order any more, so your last change wasn’t saved.',
  refused: 'We couldn’t save your last change, so the list is back in its saved order. Try again.',
  unreachable: 'We couldn’t save your last change, so the list is back in its saved order. Check your connection and try again.',
};

function toRequest(change: OrderChange): { body?: object; method: string; path: string } {
  switch (change.kind) {
    case 'place':
      return { body: { afterItemId: change.afterItemId }, method: 'PUT', path: `${change.itemId}/place` };
    case 'unplace':
      return { method: 'DELETE', path: `${change.itemId}/place` };
    case 'place-last':
      return { body: { itemIds: change.itemIds }, method: 'POST', path: 'order' };
    case 'clear':
      return { method: 'DELETE', path: 'order' };
  }
}

async function save(change: OrderChange, watchlistId: string): Promise<SaveResult> {
  const { body, method, path } = toRequest(change);

  try {
    const response = await fetch(`/api/watchlist/${path}?watchlist_id=${encodeURIComponent(watchlistId)}`, {
      body: body && JSON.stringify(body),
      headers: body && { 'content-type': 'application/json' },
      // Lets the change on its way out finish when the page is closed.
      keepalive: true,
      method,
    });

    if (response.ok) return 'saved';

    return response.status === 403 ? 'forbidden' : 'refused';
  } catch {
    return 'unreachable';
  }
}

export interface ListOrderEditor {
  /** Shows a change at once and saves it in the background, one at a time. */
  change(change: OrderChange): void;
  error: string | null;
  isSaving: boolean;
  /** Places every movie. `today` is the viewer's date. */
  placeAllSoonestFirst(today: string): void;
}

/**
 * Changes a list's order. `items` are as saved, and `shownItems` have the changes
 * that are still being saved too.
 */
export function useListOrder({
  initialItems,
  items,
  setItems,
  watchlistId,
}: {
  /** As the server sent them with the page, and again after each refresh. */
  initialItems: ItemInList[];
  items: ItemInList[];
  setItems(update: ItemInList[] | ((current: ItemInList[]) => ItemInList[])): void;
  watchlistId: string;
}): ListOrderEditor & { shownItems: ItemInList[] } {
  const router = useRouter();
  /** On screen but not saved yet, first made first. The state is for rendering. */
  const queue = useRef<OrderChange[]>([]);
  const [pending, setPending] = useState<OrderChange[]>([]);
  const isRunning = useRef(false);
  /** Set once a save failed: the server's list may then differ from ours. */
  const mayDiffer = useRef(false);
  const [error, setError] = useState<string | null>(null);

  // Otherwise a refresh changes nothing here: other people's moves would shift the
  // rows under the person's hand.
  useEffect(() => {
    if (mayDiffer.current && queue.current.length === 0) {
      setItems(initialItems);
    }
  }, [initialItems, setItems]);

  function setQueue(changes: OrderChange[]) {
    queue.current = changes;
    setPending(changes);
  }

  async function saveQueue() {
    isRunning.current = true;
    let result: SaveResult = 'saved';

    while (queue.current.length > 0) {
      const change = queue.current[0];
      result = await save(change, watchlistId);

      if (result === 'saved') {
        setItems((current) => applyOrderChange(current, change));
        setQueue(queue.current.slice(1));
      } else {
        // The later ones were made on top of this one.
        setQueue([]);
        mayDiffer.current = true;
        setError(ERROR_MESSAGES[result]);
      }
    }

    isRunning.current = false;

    // Keeps Back and Forward from showing the old order, and after a failure
    // brings what the server has. Offline, it would replace the page with an error.
    if (result !== 'unreachable') router.refresh();
  }

  function change(next: OrderChange) {
    const [saving, ...waiting] = queue.current;
    const last = waiting[waiting.length - 1];

    setError(null);

    // A movie moved again before its last move was sent needs only the new one.
    if (last && 'itemId' in last && 'itemId' in next && last.itemId === next.itemId) {
      waiting.pop();
    }

    setQueue(saving ? [saving, ...waiting, next] : [next]);

    if (!isRunning.current) void saveQueue();
  }

  const shownItems = pending.reduce<ItemInList[]>(applyOrderChange, items);

  return {
    change,
    error,
    isSaving: pending.length > 0,
    placeAllSoonestFirst(today) {
      // Also the ones this person has watched: on a shared list, leaving them out
      // would show the others which they are.
      const itemIds = selectWatchlistItems(
        shownItems, { filter: 'all', sort: 'release-soonest' }, today,
      ).map((item) => item.id);

      for (let start = 0; start < itemIds.length; start += MAX_ITEMS_PLACED_AT_ONCE) {
        change({
          itemIds: itemIds.slice(start, start + MAX_ITEMS_PLACED_AT_ONCE),
          kind: 'place-last',
        });
      }
    },
    shownItems,
  };
}
