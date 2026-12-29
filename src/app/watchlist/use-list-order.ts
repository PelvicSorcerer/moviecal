'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

import type { ChangeableOrder, ItemInList } from '../../lib/watchlist';
import { applyOrderChange, type OrderChange } from '../../lib/watchlist/arrange';
import { MAX_ITEMS_PLACED_AT_ONCE } from '../../lib/watchlist/list-order';
import { selectWatchlistItems } from '../../lib/watchlist-view';

type SaveResult = 'forbidden' | 'kept-by-owner' | 'refused' | 'saved' | 'unreachable';

/** Each order is saved on its own, and none changes another. */
interface QueuedChange {
  change: OrderChange;
  order: ChangeableOrder;
}

const FORBIDDEN_MESSAGES: Record<ChangeableOrder, string> = {
  list: 'You can’t change this list’s order any more, so your last change wasn’t saved.',
  own: 'You can’t keep your own order of this list any more, so your last change wasn’t saved.',
};
const ERROR_MESSAGES: Record<Exclude<SaveResult, 'forbidden' | 'saved'>, string> = {
  'kept-by-owner': 'The last change wasn’t saved. Only the list’s owner can change the list order now. You can still make an order of your own.',
  refused: 'We couldn’t save your last change, so the list is back in its saved order. Try again.',
  unreachable: 'We couldn’t save your last change, so the list is back in its saved order. Check your connection and try again.',
};

function toRequest({ change, order }: QueuedChange): { body?: object; method: string; path: string } {
  const prefix = order === 'own' ? 'own-' : '';

  switch (change.kind) {
    case 'place':
      return { body: { afterItemId: change.afterItemId }, method: 'PUT', path: `${change.itemId}/${prefix}place` };
    case 'unplace':
      return { method: 'DELETE', path: `${change.itemId}/${prefix}place` };
    case 'place-last':
      return { body: { itemIds: change.itemIds }, method: 'POST', path: `${prefix}order` };
    case 'clear':
      return { method: 'DELETE', path: `${prefix}order` };
  }
}

async function save(queued: QueuedChange, watchlistId: string): Promise<SaveResult> {
  const { body, method, path } = toRequest(queued);

  try {
    const response = await fetch(`/api/watchlist/${path}?watchlist_id=${encodeURIComponent(watchlistId)}`, {
      body: body && JSON.stringify(body),
      headers: body && { 'content-type': 'application/json' },
      // Lets the change on its way out finish when the page is closed.
      keepalive: true,
      method,
    });

    if (response.ok) return 'saved';

    if (response.status !== 403) return 'refused';

    const answer: { code?: string } | null = await response.json().catch(() => null);

    return answer?.code === 'only_owner_can_change' ? 'kept-by-owner' : 'forbidden';
  } catch {
    return 'unreachable';
  }
}

export interface ListOrderEditor {
  /** Shows a change at once and saves it in the background, one at a time. */
  change(change: OrderChange, order: ChangeableOrder): void;
  error: string | null;
  isSaving: boolean;
  /** Places every movie. `today` is the viewer's date. */
  placeAllSoonestFirst(today: string, order: ChangeableOrder): void;
}

/**
 * Changes a list's order and the person's own. `items` are as saved, and `shownItems` have the changes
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
  const queue = useRef<QueuedChange[]>([]);
  const [pending, setPending] = useState<QueuedChange[]>([]);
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

  function setQueue(changes: QueuedChange[]) {
    queue.current = changes;
    setPending(changes);
  }

  async function saveQueue() {
    isRunning.current = true;
    let result: SaveResult = 'saved';

    while (queue.current.length > 0) {
      const queued = queue.current[0];
      const { change, order } = queued;
      result = await save(queued, watchlistId);

      if (result === 'saved') {
        setItems((current) => applyOrderChange(current, change, order));
        setQueue(queue.current.slice(1));
      } else {
        // The later ones in the same order were made on top of this one.
        setQueue(queue.current.filter((entry) => entry.order !== order));
        mayDiffer.current = true;
        setError(result === 'forbidden' ? FORBIDDEN_MESSAGES[order] : ERROR_MESSAGES[result]);
      }
    }

    isRunning.current = false;

    // Keeps Back and Forward from showing the old order, and after a failure
    // brings what the server has. Offline, it would replace the page with an error.
    if (result !== 'unreachable') router.refresh();
  }

  function change(next: OrderChange, order: ChangeableOrder) {
    const [saving, ...waiting] = queue.current;
    const last = waiting[waiting.length - 1];

    setError(null);

    // A movie moved again before its last move was sent needs only the new one.
    if (last?.order === order && 'itemId' in last.change && 'itemId' in next
      && last.change.itemId === next.itemId) {
      waiting.pop();
    }

    const queued = { change: next, order };
    setQueue(saving ? [saving, ...waiting, queued] : [queued]);

    if (!isRunning.current) void saveQueue();
  }

  const shownItems = pending.reduce(
    (current, queued) => applyOrderChange(current, queued.change, queued.order), items,
  );

  return {
    change,
    error,
    isSaving: pending.length > 0,
    placeAllSoonestFirst(today, order) {
      // Also the ones this person has watched: on a shared list, leaving them out
      // would show the others which they are.
      const itemIds = selectWatchlistItems(
        shownItems, { filter: 'all', sort: 'release-soonest' }, today,
      ).map((item) => item.id);

      for (let start = 0; start < itemIds.length; start += MAX_ITEMS_PLACED_AT_ONCE) {
        change({
          itemIds: itemIds.slice(start, start + MAX_ITEMS_PLACED_AT_ONCE),
          kind: 'place-last',
        }, order);
      }
    },
    shownItems,
  };
}
