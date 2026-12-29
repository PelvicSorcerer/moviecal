'use client';

import { useRouter } from 'next/navigation';
import { useOptimistic, useState, useTransition } from 'react';

import { Alert, Card } from '../../ui';

const CHOICES = [
  { detail: 'Anyone on it can move movies.', onlyOwner: false, title: 'Everyone on the list' },
  { detail: 'Everyone sees the order, but only you can change it.', onlyOwner: true, title: 'Only me' },
];

/** Where a shared list's owner decides who can change its order. Saved at once. */
export function WhoCanOrder({ onlyOwner, watchlistId }: {
  /** The choice as the server has it. */
  onlyOwner: boolean;
  watchlistId: string;
}) {
  const router = useRouter();
  const [isSaving, startSaving] = useTransition();
  // Shown until the page is back with what the server has.
  const [shownChoice, showChoice] = useOptimistic(onlyOwner);
  /** The last choice we got no yes for. It may have been saved all the same. */
  const [unconfirmed, setUnconfirmed] = useState<boolean | null>(null);

  function choose(next: boolean) {
    if (isSaving) return;

    setUnconfirmed(null);
    startSaving(async () => {
      showChoice(next);

      try {
        const response = await fetch(`/api/watchlist/order?watchlist_id=${encodeURIComponent(watchlistId)}`, {
          body: JSON.stringify({ onlyOwnerCanChange: next }),
          headers: { 'content-type': 'application/json' },
          method: 'PATCH',
        });

        if (!response.ok) startSaving(() => setUnconfirmed(next));
        startSaving(() => router.refresh());
      } catch {
        // Offline, a refresh would replace the page with an error.
        startSaving(() => setUnconfirmed(next));
      }
    });
  }

  return (
    <Card
      as="section"
      title="Who can change the list order"
      description="The order stays as it is, and people can always make their own."
    >
      {/* Not disabled while saving, which would take the focus away. */}
      <fieldset aria-busy={isSaving} className="grid gap-x-6 sm:grid-cols-2">
        <legend className="sr-only">Who can change the list order</legend>
        {CHOICES.map((choice) => (
          <label
            key={choice.title}
            className="-mx-2 flex min-h-11 cursor-pointer items-start gap-3 rounded-lg px-2 py-2 text-sm hover:bg-subtle"
          >
            <input
              type="radio"
              name="who-can-order"
              className="size-5 shrink-0 accent-accent"
              checked={shownChoice === choice.onlyOwner}
              onChange={() => choose(choice.onlyOwner)}
            />
            <span className="min-w-0">
              <span className="font-medium text-ink">{choice.title}</span>
              {' '}
              <span className="block text-muted">{choice.detail}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <p role="status" className="text-sm text-muted">{isSaving ? 'Saving…' : ''}</p>
      {!isSaving && unconfirmed !== null && unconfirmed !== onlyOwner ? (
        <Alert tone="error" className="mt-3">Your choice wasn’t saved. Please try again.</Alert>
      ) : null}
    </Card>
  );
}
