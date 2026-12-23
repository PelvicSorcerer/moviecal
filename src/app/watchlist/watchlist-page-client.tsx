'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';

import { formatReleaseDate } from '../../lib/format-release-date';
import type { WatchlistItem, WatchlistSummary } from '../../lib/watchlist';
import {
  DEFAULT_WATCHLIST_VIEW,
  parseWatchlistView,
  selectWatchlistItems,
  serializeWatchlistView,
  type WatchlistView,
} from '../../lib/watchlist-view';
import {
  Alert,
  Badge,
  Button,
  ButtonLink,
  Card,
  EmptyState,
  MovieCard,
  Select,
  TextField,
} from '../ui';

interface CreateSharedWatchlistResponse {
  watchlist?: WatchlistSummary;
}

const CREATE_ERROR_MESSAGE = 'We couldn’t create the list. Try again.';
const NAME_ERROR_MESSAGE = 'Enter a name of up to 80 characters.';

export interface WatchlistPageClientProps {
  initialItems: WatchlistItem[];
  initialWatchlists: WatchlistSummary[];
  overviewErrorMessage: string | null;
  personalItemsErrorMessage: string | null;
  personalWatchlistId: string | null;
}

export function WatchlistPageClient({
  initialItems,
  initialWatchlists,
  overviewErrorMessage,
  personalItemsErrorMessage,
  personalWatchlistId,
}: WatchlistPageClientProps) {
  const [items, setItems] = useState(initialItems);
  const [view, setView] = useState(DEFAULT_WATCHLIST_VIEW);

  useEffect(() => {
    function readView() {
      setView(parseWatchlistView(new URLSearchParams(window.location.search)));
    }

    readView();
    window.addEventListener('popstate', readView);
    return () => window.removeEventListener('popstate', readView);
  }, []);

  const visibleItems = selectWatchlistItems(items, view, new Date().toISOString().slice(0, 10));

  function updateView(nextView: WatchlistView) {
    const url = new URL(window.location.href);
    url.search = serializeWatchlistView(nextView, url.searchParams).toString();
    window.history.replaceState(window.history.state, '', url);
    setView(nextView);
  }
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

            {visibleItems.length === 0 ? (
              <EmptyState
                className="mt-4 border-0! py-6!"
                headingLevel={3}
                title="No movies match this filter"
                description="Choose All to see every movie on this list."
                action={
                  <Button onClick={() => updateView({ ...view, filter: 'all' })}>Clear filter</Button>
                }
              />
            ) : (
              <ul className="mt-4 divide-y divide-line border-t border-line [&>li:last-child]:pb-0">
                {visibleItems.map((item) => {
                  const isRemoving = removingItemIds[item.id] ?? false;

                  return (
                    <MovieCard
                      key={item.id}
                      as="li"
                      variant="row"
                      title={item.movie.title}
                      posterPath={item.movie.posterPath}
                      releaseDate={formatReleaseDate(item.movie.releaseDate)}
                      overview={item.movie.overview ?? undefined}
                      actions={
                        <Button
                          variant="quiet"
                          fullWidth
                          disabled={isRemoving}
                          onClick={() => {
                            void removeItem(item);
                          }}
                        >
                          {isRemoving ? 'Removing…' : 'Remove'}
                        </Button>
                      }
                    />
                  );
                })}
              </ul>
            )}
          </>
        )}
      </Card>
    </div>
  );
}
