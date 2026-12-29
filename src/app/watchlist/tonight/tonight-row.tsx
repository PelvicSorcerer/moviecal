'use client';

import Link from 'next/link';

import { cx } from '../../ui/cx';
import { OpeningIndicator } from '../../ui/opening-indicator';
import { useTonightsVote } from './use-tonights-vote';

/** On a shared list's page: what it says about tonight, and the way to the vote. */
export function TonightRow({ accountId, listId }: { accountId: string; listId: string }) {
  const { summary } = useTonightsVote(accountId, listId);

  if (!summary) return null;

  return (
    <Link
      href={`/watchlist/${listId}/tonight`}
      prefetch={false}
      className={cx(
        'flex min-h-11 items-center justify-between gap-4 rounded-xl border p-4 shadow-sm sm:px-6',
        summary.isOn ? 'border-accent/30 bg-accent-soft' : 'border-line bg-surface hover:bg-subtle',
      )}
    >
      <span className="min-w-0 [overflow-wrap:anywhere]">
        <span className="block font-semibold text-ink">
          {summary.title}
          <OpeningIndicator label="Opening the vote…" />
        </span>
        {' '}
        <span className="block min-h-5 text-sm text-muted">{summary.detail}</span>
      </span>
      <span aria-hidden="true" className="text-xl text-muted">›</span>
    </Link>
  );
}
