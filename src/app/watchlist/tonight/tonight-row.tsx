'use client';

import Link from 'next/link';

import { ButtonLink } from '../../ui/button';
import { OpeningIndicator } from '../../ui/opening-indicator';
import { useReadTonightsVote, useTonightsVote } from './use-tonights-vote';

interface VoteOnList {
  accountId: string;
  listId: string;
}

const voteHref = (listId: string) => `/watchlist/${listId}/tonight`;

/** At the top of a shared list's page while a vote is open or a movie is picked: what it is about. */
export function TonightRow({ accountId, listId }: VoteOnList) {
  const { summary } = useTonightsVote(accountId, listId);

  if (!summary?.isOn) return null;

  return (
    <Link
      href={voteHref(listId)}
      prefetch={false}
      className="relative flex min-h-11 items-center justify-between gap-4 rounded-xl border border-accent/30 bg-accent-soft p-4 shadow-sm sm:px-6"
    >
      <span className="min-w-0 [overflow-wrap:anywhere]">
        <span className="block font-semibold text-ink">
          {summary.title}
          <OpeningIndicator label="Opening the vote…" />
        </span>
        {' '}
        <span className="block min-h-5 text-sm text-muted">{summary.detail}</span>
        {summary.next ? (
          <>
            {' '}
            <span className="block text-sm text-muted">{summary.next}</span>{' '}
            {summary.credits.map(({ name }) => (
              <span key={name} className="block text-xs text-muted">{`Some showtimes by ${name}`}</span>
            ))}
          </>
        ) : null}
      </span>
      <span aria-hidden="true" className="text-xl text-muted">›</span>
    </Link>
  );
}

/** The way to the vote the rest of the time, beside the sort menu. `TonightRow` reads the vote for both. */
export function TonightButton({ accountId, listId }: VoteOnList) {
  const { summary } = useReadTonightsVote(accountId, listId);

  if (!summary || summary.isOn) return null;

  return (
    <ButtonLink href={voteHref(listId)} prefetch={false} variant="quiet" className="relative -mx-2 overflow-hidden px-2!">
      <span>
        {summary.title}
        <OpeningIndicator label="Opening the vote…" />
      </span>
    </ButtonLink>
  );
}
