'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import type {
  EveryonesOrderState,
  ItemInList,
  WatchedMovies,
  WatchlistItem,
  WatchlistSummary,
} from '../../lib/watchlist';
import { isPlacedIn } from '../../lib/watchlist/list-order';
import type { OrderStates, WatchlistShow, WatchlistView } from '../../lib/watchlist-view';
import {
  Alert,
  Button,
  ButtonLink,
  Card,
  EmptyState,
  Menu,
  MenuItem,
  PageHeader,
  TextField,
} from '../ui';
import { TonightButton, TonightRow } from './tonight/tonight-row';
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
  canChangeOwnOrder = false,
  everyonesOrder = null,
  initialItems,
  initialWatched = {},
  inviteHref,
  onlyOwnerCanChangeOrder = false,
  showtimesEnabled,
  voterId,
  watchlist,
}: {
  /** Whether this person can change the list's own order. */
  canChangeOrder?: boolean;
  /** Whether this person can keep an order of their own, as on a shared list. */
  canChangeOwnOrder?: boolean;
  /** Null while there is none. */
  everyonesOrder?: EveryonesOrderState | null;
  initialItems: ItemInList[];
  initialWatched?: WatchedMovies;
  /** Where the "Invite people" link goes. Only passed for the list's owner. */
  inviteHref?: string;
  /** The owner's choice of who can change the list's own order. */
  onlyOwnerCanChangeOrder?: boolean;
  showtimesEnabled?: boolean;
  /** The person's account, on a list with someone to vote with about tonight. */
  voterId?: string;
  watchlist: WatchlistSummary;
}) {
  const router = useRouter();
  const [savedItems, setItems] = useState(initialItems);
  const { shownItems, ...order } = useListOrder({
    initialItems, isShared: watchlist.kind === 'shared', items: savedItems, setItems, watchlistId: watchlist.id,
  });
  // Nobody moves movies in everyone's order here, so it is always the latest one read.
  const everyonesPlaces = new Map(initialItems.map((item) => [item.id, item.everyonesPlace]));
  const items = shownItems.map((item) => ({ ...item, everyonesPlace: everyonesPlaces.get(item.id) }));
  const isArranged = (kind: 'list' | 'own') => items.some((item) => isPlacedIn(item, kind));
  const orders: OrderStates = {
    everyones: { arranged: everyonesOrder !== null, canChange: false },
    list: { arranged: isArranged('list'), canChange: canChangeOrder },
    own: { arranged: isArranged('own'), canChange: canChangeOwnOrder },
  };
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
    arranging, query: viewQuery, startArranging, stopArranging, updateView, view,
  } = useWatchlistView(orders);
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

  // Watched is about other movies than tonight's.
  const votes = voterId && view.show === 'to-watch' ? { accountId: voterId, listId: watchlist.id } : null;
  const offersRename = canRename && !isEditingName;
  const movieCount = `${items.length} ${items.length === 1 ? 'movie' : 'movies'}`;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={name}
        description={`${watchlist.kind === 'personal' ? 'Private list' : 'Shared list'} · ${movieCount}`}
        back={{ href: '/watchlist', label: 'Watchlists' }}
        actions={
          <>
            {watchlist.canEdit && items.length > 0 ? (
              <ButtonLink href={searchHref} variant="primary">Add movies</ButtonLink>
            ) : null}
            {offersRename || inviteHref || watchlist.canEdit ? (
              <Menu label="More">
                <div className="py-1">
                  {offersRename ? <MenuItem onSelect={() => setIsEditingName(true)}>Rename</MenuItem> : null}
                  {inviteHref ? <MenuItem href={inviteHref}>Invite people</MenuItem> : null}
                  {watchlist.canEdit ? (
                    <MenuItem href={`/watchlist/import?list=${encodeURIComponent(watchlist.id)}`}>
                      Import a list
                    </MenuItem>
                  ) : null}
                </div>
              </Menu>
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

      {votes && items.length > 0 ? <TonightRow {...votes} /> : null}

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
        <Card as="section" flush>
          <h2 className="sr-only">Movies</h2>
          <div className="p-4 pb-2 sm:px-6">
            <WatchedSwitch counts={watched.counts} show={view.show} onChange={showMovies} />
          </div>
          <WatchlistBrowser
            arranging={arranging}
            everyonesOrder={everyonesOrder}
            isRemoving={(item) => removingItemIds[item.id] ?? false}
            kind={watchlist.kind}
            listHref={listHref}
            onRemove={watchlist.canEdit ? (item) => void removeItem(item) : undefined}
            onStartArranging={(next) => {
              watched.settle();
              startArranging(next);
            }}
            onStopArranging={stopArranging}
            onViewChange={changeView}
            onlyOwnerCanChangeOrder={onlyOwnerCanChangeOrder}
            order={order}
            orders={orders}
            showtimesEnabled={showtimesEnabled}
            tonightButton={votes ? <TonightButton {...votes} /> : undefined}
            view={view}
            watched={watched}
          />
        </Card>
      )}
    </div>
  );
}
