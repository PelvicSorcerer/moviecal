'use client';

import Link from 'next/link';
import { useState } from 'react';

import type { WatchedMovies, WatchlistItem, WatchlistSummary } from '../../lib/watchlist';
import {
  countLeftTheaters,
  selectWatchlistItems,
  THEATRICAL_RUN_DAYS,
  type WatchlistShow,
  type WatchlistView,
} from '../../lib/watchlist-view';
import {
  Alert,
  Badge,
  Button,
  ButtonLink,
  Card,
  EmptyState,
  Select,
  TextField,
} from '../ui';
import { useWatchedMovies } from './use-watched-movies';
import { useWatchlistView } from './use-watchlist-view';
import { WatchedEmptyState, WatchedSwitch, WatchlistMovies } from './watchlist-movies';

interface CreateSharedWatchlistResponse {
  watchlist?: WatchlistSummary;
}

const CREATE_ERROR_MESSAGE = 'We couldn’t create the list. Try again.';
const NAME_ERROR_MESSAGE = 'Enter a name of up to 80 characters.';

export interface WatchlistPageClientProps {
  initialItems: WatchlistItem[];
  initialWatched?: WatchedMovies;
  initialWatchlists: WatchlistSummary[];
  overviewErrorMessage: string | null;
  personalItemsErrorMessage: string | null;
  personalWatchlistId: string | null;
}

export function WatchlistPageClient({
  initialItems,
  initialWatched = {},
  initialWatchlists,
  overviewErrorMessage,
  personalItemsErrorMessage,
  personalWatchlistId,
}: WatchlistPageClientProps) {
  const [items, setItems] = useState(initialItems);
  const { updateView, view } = useWatchlistView();
  const [watchlists, setWatchlists] = useState(initialWatchlists);
  const [createName, setCreateName] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [nameErrorMessage, setNameErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [isCreatingWatchlist, setIsCreatingWatchlist] = useState(false);
  const [removingItemIds, setRemovingItemIds] = useState<Record<string, boolean>>(
    {},
  );

  const personalWatchlist =
    watchlists.find((watchlist) => watchlist.id === personalWatchlistId)
    ?? watchlists.find((watchlist) => watchlist.kind === 'personal')
    ?? null;

  const watched = useWatchedMovies({
    initialWatched,
    items,
    watchlistId: personalWatchlist?.id ?? null,
  });
  const shownItems = watched.itemsFor(view.show);
  const today = new Date().toISOString().slice(0, 10);
  const visibleItems = view.show === 'watched'
    ? shownItems
    : selectWatchlistItems(shownItems, view, today);
  const leftTheatersCount = view.show === 'watched'
    ? 0
    : countLeftTheaters(shownItems, view, today);
  const showLeftTheatersButton = (
    <Button onClick={() => updateView({ ...view, sort: 'release-latest' })}>
      Show latest first
    </Button>
  );

  function showMovies(show: WatchlistShow) {
    watched.settle();
    updateView({ ...view, show });
  }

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
      setCreateName('');
      setStatusMessage(`Created ${nextWatchlist.name}.`);
    } catch {
      setErrorMessage(CREATE_ERROR_MESSAGE);
    } finally {
      setIsCreatingWatchlist(false);
    }
  }

  async function removeItem(item: WatchlistItem) {
    setErrorMessage(null);
    setStatusMessage(null);
    setRemovingItemIds((current) => ({
      ...current,
      [item.id]: true,
    }));

    try {
      const response = await fetch(
        `/api/watchlist/${item.id}?watchlist_id=${encodeURIComponent(
          personalWatchlist?.id ?? '',
        )}`,
        {
        method: 'DELETE',
        },
      );
      if (response.status === 404) {
        setErrorMessage(
          `${item.movie.title} is no longer on this list. Refresh the page to see the latest.`,
        );
        return;
      }

      if (!response.ok) {
        setErrorMessage(`We couldn’t remove ${item.movie.title}. Try again.`);
        return;
      }

      setItems((current) => current.filter((entry) => entry.id !== item.id));
      setStatusMessage(`Removed ${item.movie.title} from ${personalWatchlist?.name ?? 'your watchlist'}.`);
    } catch {
      setErrorMessage(`We couldn’t remove ${item.movie.title}. Try again.`);
    } finally {
      setRemovingItemIds((current) => ({
        ...current,
        [item.id]: false,
      }));
    }
  }

  const personalName = personalWatchlist?.name ?? 'My watchlist';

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
        {overviewErrorMessage ? (
          <div className="border-t border-line p-4 sm:p-6">
            <Alert tone="error" title="We couldn’t load your lists">
              {overviewErrorMessage}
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
                <Link
                  href={`/watchlist/${watchlist.id}`}
                  className="min-w-0 font-medium text-ink [overflow-wrap:anywhere] after:absolute after:inset-0"
                >
                  {watchlist.name}
                </Link>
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

      <Card
        as="section"
        title={personalName}
        description={
          personalItemsErrorMessage || items.length === 0
            ? undefined
            : `${items.length} ${items.length === 1 ? 'movie' : 'movies'}`
        }
        actions={
          personalItemsErrorMessage || items.length === 0 ? undefined : (
            <WatchedSwitch counts={watched.counts} show={view.show} onChange={showMovies} />
          )
        }
      >
        {personalItemsErrorMessage ? (
          <Alert tone="error" title="We couldn’t load your movies">
            {personalItemsErrorMessage}
          </Alert>
        ) : items.length === 0 ? (
          <EmptyState
            className="border-0! py-6!"
            headingLevel={3}
            title="Your watchlist is empty"
            description="Search for a movie and add it to see its release date here."
            action={
              <ButtonLink href="/search" variant="primary">
                Search movies
              </ButtonLink>
            }
          />
        ) : (
          <>
            {view.show === 'to-watch' && shownItems.length > 0 ? (
              <div className="grid gap-4 sm:grid-cols-2">
                <Select
                  label="Sort movies"
                  value={view.sort}
                  onChange={(event) => updateView({ ...view, sort: event.target.value as WatchlistView['sort'] })}
                >
                  <option value="added-newest">Date added: newest first</option>
                  <option value="added-oldest">Date added: oldest first</option>
                  <option value="release-soonest">Release date: soonest first</option>
                  <option value="release-latest">Release date: latest first</option>
                  <option value="title">Title: A–Z</option>
                </Select>
                <Select
                  label="Filter movies"
                  value={view.filter}
                  onChange={(event) => updateView({ ...view, filter: event.target.value as WatchlistView['filter'] })}
                  hint="A movie counts as released from its release date, in UTC. Movies with no release date only show under All."
                >
                  <option value="all">All</option>
                  <option value="upcoming">Upcoming</option>
                  <option value="released">Released</option>
                </Select>
              </div>
            ) : null}

            {visibleItems.length > 0 && leftTheatersCount > 0 ? (
              <div className="mt-4 flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-sm text-muted">
                  {leftTheatersCount === 1
                    ? '1 movie is left out because it has'
                    : `${leftTheatersCount} movies are left out because they have`}
                  {` probably left theaters (released more than ${THEATRICAL_RUN_DAYS} days ago).`}
                </p>
                <div className="shrink-0">{showLeftTheatersButton}</div>
              </div>
            ) : null}

            {shownItems.length === 0 ? (
              <WatchedEmptyState show={view.show} />
            ) : visibleItems.length === 0 && leftTheatersCount > 0 ? (
              <EmptyState
                className="mt-4 border-0! py-6!"
                headingLevel={3}
                title="These movies have probably left theaters"
                description={`Soonest first leaves out movies released more than ${THEATRICAL_RUN_DAYS} days ago. Latest first includes them.`}
                action={showLeftTheatersButton}
              />
            ) : visibleItems.length === 0 ? (
              <EmptyState
                className="mt-4 border-0! py-6!"
                headingLevel={3}
                title="No movies match this filter"
                description="Choose All to see every movie you still have to watch."
                action={
                  <Button onClick={() => updateView({ ...view, filter: 'all' })}>Clear filter</Button>
                }
              />
            ) : (
              <WatchlistMovies
                className="mt-4 [&>li:last-child]:pb-0"
                isRemoving={(item) => removingItemIds[item.id] ?? false}
                items={visibleItems}
                onRemove={(item) => void removeItem(item)}
                watched={watched}
              />
            )}
          </>
        )}
      </Card>
    </div>
  );
}
