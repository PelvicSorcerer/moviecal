'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import type { ItemInList, WatchedMovies, WatchlistItem, WatchlistSummary } from '../../lib/watchlist';
import type { WatchlistShow, WatchlistView } from '../../lib/watchlist-view';
import {
  Alert,
  Button,
  ButtonLink,
  Card,
  EmptyState,
  PageHeader,
  TextField,
} from '../ui';
import { useListOrder } from './use-list-order';
import { useWatchedMovies } from './use-watched-movies';
import { useWatchlistView } from './use-watchlist-view';
import { WatchlistBrowser } from './watchlist-browser';
import { WatchedSwitch } from './watchlist-movies';

interface RenameWatchlistResponse {
  watchlist?: WatchlistSummary;
}

const RENAME_ERROR_MESSAGE = 'We couldn’t rename the list. Try again.';
const NAME_ERROR_MESSAGE = 'Enter a name of up to 80 characters.';

export function WatchlistDetailClient({
  canChangeOrder = false,
  initialItems,
  initialWatched = {},
  inviteHref,
  showtimesEnabled,
  watchlist,
}: {
  /** Whether this person can change the list's own order. */
  canChangeOrder?: boolean;
  initialItems: ItemInList[];
  initialWatched?: WatchedMovies;
  /** Where the "Invite people" link goes. Only passed for the list's owner. */
  inviteHref?: string;
  showtimesEnabled?: boolean;
  watchlist: WatchlistSummary;
}) {
  const router = useRouter();
  const [savedItems, setItems] = useState(initialItems);
  const { shownItems: items, ...order } = useListOrder({
    initialItems, items: savedItems, setItems, watchlistId: watchlist.id,
  });
  const isArranged = items.some((item) => item.listPlace);
  const [name, setName] = useState(watchlist.name);
  const [renameInput, setRenameInput] = useState(watchlist.name);
  const [isEditingName, setIsEditingName] = useState(false);
  const [isRenaming, setIsRenaming] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [nameErrorMessage, setNameErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [removingItemIds, setRemovingItemIds] = useState<Record<string, boolean>>(
    {},
  );

  const {
    isArranging, query: viewQuery, startArranging, stopArranging, updateView, view,
  } = useWatchlistView({ canArrange: canChangeOrder, isArranged });
  const watched = useWatchedMovies({ initialWatched, items, watchlistId: watchlist.id });

  function showMovies(show: WatchlistShow) {
    watched.settle();
    updateView({ ...view, show });
  }

  function changeView(nextView: WatchlistView) {
    // Choosing the list's order can open the rows for arranging, which have no
    // place for what was just marked as watched.
    if (nextView.sort === 'custom') watched.settle();
    updateView(nextView);
  }

  const listHref = `/watchlist/${watchlist.id}${viewQuery ? `?${viewQuery}` : ''}`;
  // Search then adds to this list. Someone who can only view it gets a plain search.
  const searchHref = watchlist.canEdit
    ? `/search?list=${encodeURIComponent(watchlist.id)}`
    : '/search';
  const canRename = watchlist.kind === 'shared' && watchlist.canEdit;

  async function removeItem(item: WatchlistItem) {
    setErrorMessage(null);
    setStatusMessage(null);
    setRemovingItemIds((current) => ({
      ...current,
      [item.id]: true,
    }));

    try {
      const response = await fetch(
        `/api/watchlist/${item.id}?watchlist_id=${encodeURIComponent(watchlist.id)}`,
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
      setStatusMessage(`Removed ${item.movie.title} from ${name}.`);
      router.refresh();
    } catch {
      setErrorMessage(`We couldn’t remove ${item.movie.title}. Try again.`);
    } finally {
      setRemovingItemIds((current) => ({
        ...current,
        [item.id]: false,
      }));
    }
  }

  async function renameWatchlist(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    setNameErrorMessage(null);
    setStatusMessage(null);
    setIsRenaming(true);

    try {
      const response = await fetch(`/api/watchlist/shared/${watchlist.id}`, {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
        },
        body: JSON.stringify({ name: renameInput }),
      });

      if (response.status === 400) {
        setNameErrorMessage(NAME_ERROR_MESSAGE);
        return;
      }

      const payload = (await response.json()) as RenameWatchlistResponse;

      if (!response.ok || !payload.watchlist) {
        setErrorMessage(RENAME_ERROR_MESSAGE);
        return;
      }

      setName(payload.watchlist.name);
      setRenameInput(payload.watchlist.name);
      setIsEditingName(false);
      setStatusMessage(`Renamed watchlist to ${payload.watchlist.name}.`);
      router.refresh();
    } catch {
      setErrorMessage(RENAME_ERROR_MESSAGE);
    } finally {
      setIsRenaming(false);
    }
  }

  const movieCount = `${items.length} ${items.length === 1 ? 'movie' : 'movies'}`;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={name}
        description={`${watchlist.kind === 'personal' ? 'Private list' : 'Shared list'} · ${movieCount}`}
        back={{ href: '/watchlist', label: 'Watchlists' }}
        actions={
          <>
            {canRename && !isEditingName ? (
              <Button onClick={() => setIsEditingName(true)}>Rename</Button>
            ) : null}
            {inviteHref ? <ButtonLink href={inviteHref}>Invite people</ButtonLink> : null}
            {watchlist.canEdit ? (
              <ButtonLink href={`/watchlist/import?list=${encodeURIComponent(watchlist.id)}`}>
                Import a list
              </ButtonLink>
            ) : null}
            {watchlist.canEdit && items.length > 0 ? (
              <ButtonLink href={searchHref} variant="primary">Add movies</ButtonLink>
            ) : null}
          </>
        }
      />

      {canRename && isEditingName ? (
        <Card as="section" title="Rename this list">
          <form
            className="flex flex-col gap-3 sm:flex-row sm:items-start"
            onSubmit={(event) => void renameWatchlist(event)}
          >
            <TextField
              label="List name"
              name="name"
              value={renameInput}
              onChange={(event) => {
                setRenameInput(event.target.value);
                setNameErrorMessage(null);
              }}
              maxLength={80}
              autoFocus
              error={nameErrorMessage}
              className="flex-1 sm:max-w-sm"
            />
            <div className="flex gap-2 sm:mt-[1.625rem]">
              <Button type="submit" variant="primary" disabled={isRenaming}>
                {isRenaming ? 'Saving…' : 'Save name'}
              </Button>
              <Button
                disabled={isRenaming}
                onClick={() => {
                  setRenameInput(name);
                  setNameErrorMessage(null);
                  setIsEditingName(false);
                }}
              >
                Cancel
              </Button>
            </div>
          </form>
        </Card>
      ) : null}

      <div aria-live="polite" className="empty:-mb-6">
        {statusMessage ? <Alert tone="success" role={undefined}>{statusMessage}</Alert> : null}
      </div>

      {errorMessage ? <Alert tone="error">{errorMessage}</Alert> : null}

      {!watchlist.canEdit ? (
        <Alert title="View only" role="note">
          You can see the movies on {name}, but you can’t add or remove them.
        </Alert>
      ) : null}

      {items.length === 0 ? (
        <EmptyState
          title="This watchlist is empty"
          description={
            watchlist.canEdit
              ? `Search for a movie and add it to ${name}.`
              : 'Nothing has been added to this list yet.'
          }
          action={
            <ButtonLink href={searchHref} variant="primary">Search movies</ButtonLink>
          }
        />
      ) : (
        <Card
          as="section"
          flush
          title="Movies"
          description={
            watchlist.kind === 'shared' ? 'Only you can see what you’ve watched.' : undefined
          }
          actions={
            <WatchedSwitch counts={watched.counts} show={view.show} onChange={showMovies} />
          }
        >
          <WatchlistBrowser
            canArrange={canChangeOrder}
            isArranged={isArranged}
            isArranging={isArranging}
            isRemoving={(item) => removingItemIds[item.id] ?? false}
            kind={watchlist.kind}
            listHref={listHref}
            onRemove={watchlist.canEdit ? (item) => void removeItem(item) : undefined}
            onStartArranging={() => {
              watched.settle();
              startArranging();
            }}
            onStopArranging={stopArranging}
            onViewChange={changeView}
            order={order}
            showtimesEnabled={showtimesEnabled}
            view={view}
            watched={watched}
          />
        </Card>
      )}
    </div>
  );
}
