'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { formatReleaseDate } from '../../lib/format-release-date';
import type { WatchlistOverviewSummary, WatchlistSummary } from '../../lib/watchlist';
import { Alert, Badge, Button, Card, OpeningIndicator, TextField } from '../ui';
import { CalendarTipCard, WelcomeCard } from './first-step-cards';
import { endFirstStep, useFirstStep } from './first-steps';
import { useLocalToday } from './use-local-today';

interface CreateSharedWatchlistResponse {
  watchlist?: WatchlistSummary;
}

const CREATE_ERROR_MESSAGE = 'We couldn’t create the list. Try again.';
const NAME_ERROR_MESSAGE = 'Enter a name of up to 80 characters.';
const EMPTY_SUMMARY: WatchlistOverviewSummary = {
  movieCount: 0,
  toWatchCount: 0,
  upcomingReleases: [],
};

/** Nothing when the counts could not be loaded. */
function SummaryLines({
  summary,
  today,
}: {
  summary?: WatchlistOverviewSummary;
  today: string;
}) {
  if (!summary) return null;

  const { movieCount, toWatchCount, upcomingReleases } = summary;
  const nextRelease = upcomingReleases.find(({ releaseDate }) => releaseDate >= today);

  return (
    <div className="mt-1 text-sm text-muted">
      <p>
        {movieCount === 0
          ? 'No movies yet'
          : toWatchCount === 0
            ? 'Everything watched'
            : `${toWatchCount} to watch`}
      </p>
      {nextRelease ? (
        <p>{`Next out: ${nextRelease.title}, ${formatReleaseDate(nextRelease.releaseDate)}`}</p>
      ) : null}
    </div>
  );
}

export interface WatchlistPageClientProps {
  accountId: string;
  /** By list id. A list with no entry is shown without its counts. */
  initialSummaries: Record<string, WatchlistOverviewSummary>;
  initialWatchlists: WatchlistSummary[];
  /** Signed up recently enough for the calendar tip. */
  isNewAccount: boolean;
  loadFailed: boolean;
}

/** The index of lists. Movies are only shown on each list's own page. */
export function WatchlistPageClient({
  accountId,
  initialSummaries,
  initialWatchlists,
  isNewAccount,
  loadFailed,
}: WatchlistPageClientProps) {
  const router = useRouter();
  const today = useLocalToday();
  const [watchlists, setWatchlists] = useState(initialWatchlists);
  const [summaries, setSummaries] = useState(initialSummaries);
  const [createName, setCreateName] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [nameErrorMessage, setNameErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [isCreatingWatchlist, setIsCreatingWatchlist] = useState(false);
  const { pending, step } = useFirstStep({
    accountId,
    isNew: isNewAccount,
    summaries,
    today,
    watchlists,
  });

  async function createSharedWatchlist(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    setNameErrorMessage(null);
    setStatusMessage(null);
    setIsCreatingWatchlist(true);

    try {
      const response = await fetch('/api/watchlist/shared', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
        },
        body: JSON.stringify({ name: createName }),
      });

      if (response.status === 400) {
        setNameErrorMessage(NAME_ERROR_MESSAGE);
        return;
      }

      const payload = (await response.json()) as CreateSharedWatchlistResponse;

      if (!response.ok || !payload.watchlist) {
        setErrorMessage(CREATE_ERROR_MESSAGE);
        return;
      }

      const nextWatchlist = payload.watchlist;

      setWatchlists((current) => [...current, nextWatchlist]);
      setSummaries((current) => ({ ...current, [nextWatchlist.id]: EMPTY_SUMMARY }));
      setCreateName('');
      setStatusMessage(`Created ${nextWatchlist.name}.`);
      // Otherwise Back and Forward show the pages as they were before.
      router.refresh();
    } catch {
      setErrorMessage(CREATE_ERROR_MESSAGE);
    } finally {
      setIsCreatingWatchlist(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div aria-live="polite" className="empty:-mb-6">
        {statusMessage ? (
          <Alert tone="success" role={undefined}>
            {statusMessage}
          </Alert>
        ) : null}
      </div>

      {errorMessage ? <Alert tone="error">{errorMessage}</Alert> : null}

      <Card as="section" flush title="Your lists">
        {loadFailed ? (
          <div className="border-t border-line p-4 sm:p-6">
            <Alert tone="error" title="We couldn’t load your lists">
              Refresh the page to try again.
            </Alert>
          </div>
        ) : watchlists.length === 0 ? (
          <p className="border-t border-line p-4 text-sm text-muted sm:px-6">
            You don’t have any lists yet. Create one below.
          </p>
        ) : (
          <ul className="divide-y divide-line border-t border-line">
            {watchlists.map((watchlist) => (
              <li
                key={watchlist.id}
                className="relative flex min-h-14 items-center justify-between gap-3 px-4 py-3 hover:bg-subtle sm:px-6"
              >
                <div className="min-w-0 [overflow-wrap:anywhere]">
                  <Link
                    href={`/watchlist/${watchlist.id}`}
                    className="font-medium text-ink after:absolute after:inset-0"
                  >
                    {watchlist.name}
                    <OpeningIndicator label="Opening list…" />
                  </Link>
                  <SummaryLines summary={summaries[watchlist.id]} today={today} />
                </div>
                <span className="flex shrink-0 items-center gap-3">
                  {watchlist.kind === 'personal' ? (
                    <Badge>Private</Badge>
                  ) : (
                    <Badge tone="accent">Shared</Badge>
                  )}
                  <span aria-hidden="true" className="text-lg leading-none text-muted">
                    ›
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}

        <form
          className="flex flex-col gap-3 border-t border-line p-4 sm:flex-row sm:items-start sm:p-6"
          onSubmit={(event) => {
            void createSharedWatchlist(event);
          }}
        >
          <TextField
            id="watchlist-name"
            label="New shared list"
            name="name"
            value={createName}
            onChange={(event) => {
              setCreateName(event.target.value);
              setNameErrorMessage(null);
            }}
            placeholder="Friday movie night"
            maxLength={80}
            hint={nameErrorMessage ? undefined : 'Name it now, then invite people from the list’s page.'}
            error={nameErrorMessage}
            className="flex-1"
          />
          <Button type="submit" disabled={isCreatingWatchlist} className="sm:mt-[1.625rem]">
            {isCreatingWatchlist ? 'Creating…' : 'Create list'}
          </Button>
        </form>
      </Card>

      {step ? (
        <div className={pending ? 'invisible' : undefined}>
          {step === 'welcome' ? (
            <WelcomeCard listId={watchlists[0].id} listName={watchlists[0].name} />
          ) : (
            <CalendarTipCard onEnd={() => endFirstStep(accountId, 'calendar-tip')} />
          )}
        </div>
      ) : null}
    </div>
  );
}
