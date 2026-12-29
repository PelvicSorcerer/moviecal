import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react';

import type {
  ChangeableOrder,
  EveryonesOrderState,
  PeoplesOrder,
  WatchlistItem,
  WatchlistKind,
} from '../../lib/watchlist';
import { describeOrderChange, toOrderRows, type OrderChange } from '../../lib/watchlist/arrange';
import { isPlacedIn } from '../../lib/watchlist/list-order';
import {
  hasLeftTheaters,
  offeredOrders,
  orderShownBy,
  ordersToStart,
  selectWatchlistItems,
  SORT_FOR_ORDER,
  type OrderStates,
  type WatchlistView,
} from '../../lib/watchlist-view';
import { Alert, Button, EmptyState, Select } from '../ui';
import { ArrangeList } from './arrange-list';
import { HelpMeOrder } from './help-me-order';
import { OrderQuestion } from './order-question';
import type { ListOrderEditor } from './use-list-order';
import { useLocalToday } from './use-local-today';
import type { WatchedMoviesState } from './use-watched-movies';
import { WatchedEmptyState, WatchlistMovies } from './watchlist-movies';

/** Each says who it is for. The last two are only on shared lists. */
const ORDER_LABELS: Record<PeoplesOrder, string> = {
  everyones: 'Everyone’s order (all put together)',
  list: 'List order (same for everyone)',
  own: 'My order (only you see it)',
};

const NEW_ORDER = 'new-order';

/** The movies of one list, with its sort and filter. Goes inside a flush card. */
export function WatchlistBrowser({
  arranging,
  everyonesOrder,
  isRemoving,
  kind,
  listHref,
  onRemove,
  onStartArranging,
  onStopArranging,
  onViewChange,
  onlyOwnerCanChangeOrder,
  order,
  orders,
  showtimesEnabled,
  tonightButton,
  view,
  watched,
}: {
  /** The order being changed, if any. */
  arranging: ChangeableOrder | null;
  everyonesOrder: EveryonesOrderState | null;
  isRemoving(item: WatchlistItem): boolean;
  kind: WatchlistKind;
  listHref: string;
  /** Leave out when the person cannot change the list. */
  onRemove?(item: WatchlistItem): void;
  onStartArranging(order: ChangeableOrder): void;
  onStopArranging(): void;
  onViewChange(view: WatchlistView): void;
  onlyOwnerCanChangeOrder: boolean;
  order: ListOrderEditor;
  orders: OrderStates;
  showtimesEnabled?: boolean;
  /** The way to tonight's vote while there is none. */
  tonightButton?: ReactNode;
  view: WatchlistView;
  watched: WatchedMoviesState;
}) {
  const today = useLocalToday();
  const shownItems = watched.itemsFor(view.show);
  const [announcement, setAnnouncement] = useState('');
  const controlsRef = useRef<HTMLDivElement>(null);
  /** What the question "Who is this order for?" was asked for, while it is on screen. */
  const [asksFor, setAsksFor] = useState<'arranging' | 'help' | null>(null);
  /** The order that Help me order is working on. */
  const [helping, setHelping] = useState<ChangeableOrder | null>(null);
  /** Movies skipped there. They aren't suggested again until the page is opened again. */
  const [skippedIds, setSkippedIds] = useState<string[]>([]);
  const startable = ordersToStart(orders);
  const changeable = (['list', 'own'] as const).filter((candidate) => orders[candidate].canChange);

  // Otherwise they would be there again on the way back from Watched.
  if (view.show !== 'to-watch' && (asksFor || helping)) {
    setAsksFor(null);
    setHelping(null);
  }

  // With one possible answer there is nothing to ask.
  const isAsking = asksFor !== null && !arranging
    && (asksFor === 'help' ? changeable : startable).length > 1;
  const hidesControls = arranging !== null || helping !== null || isAsking;
  const hadNoControls = useRef(false);

  // The button that ended it is gone, so the focus goes to what took its place.
  useEffect(() => {
    if (hadNoControls.current && !hidesControls) controlsRef.current?.focus({ preventScroll: true });
    hadNoControls.current = hidesControls;
  }, [hidesControls]);

  function startArranging(next: ChangeableOrder) {
    setAsksFor(null);
    onStartArranging(next);
  }

  function startHelping(next: ChangeableOrder) {
    // It has no place for what was just marked as watched.
    watched.settle();
    setAsksFor(null);
    if (arranging) onStopArranging();
    if (view.filter !== 'all') onViewChange({ ...view, filter: 'all' });
    setHelping(next);
  }

  /** `?help=` names the order, as in the link after an import. Going back or reloading doesn't open it again. */
  const openHelpFromAddress = useEffectEvent(() => {
    const url = new URL(window.location.href);
    const wanted = changeable.find((candidate) => candidate === url.searchParams.get('help'));
    if (!url.searchParams.has('help')) return;

    url.searchParams.delete('help');
    window.history.replaceState(null, '', url);
    if (wanted) startHelping(wanted);
  });

  useEffect(() => openHelpFromAddress(), []);

  function chooseSort(value: string) {
    if (value !== NEW_ORDER) {
      onViewChange({ ...view, sort: value as WatchlistView['sort'] });
    } else if (startable.length > 1) {
      setAsksFor('arranging');
    } else {
      startArranging(startable[0]);
    }
  }

  const watchedNote = kind === 'shared' ? (
    <p className="-mt-1 px-4 pb-4 text-sm text-muted sm:px-6">Only you can see what you’ve watched.</p>
  ) : null;

  if (shownItems.length === 0) {
    return (
      <>
        {view.show === 'watched' ? watchedNote : <div className="px-4 pb-2 empty:hidden sm:px-6">{tonightButton}</div>}
        <WatchedEmptyState className="border-t border-line" show={view.show} />
      </>
    );
  }

  // Watched keeps its own order, most recently watched first.
  if (view.show === 'watched') {
    return (
      <>
        {watchedNote}
        <WatchlistMovies
          className="px-4 sm:px-6"
          isRemoving={isRemoving}
          items={shownItems}
          listHref={listHref}
          onRemove={onRemove}
          watched={watched}
        />
      </>
    );
  }

  const shownOrder = orderShownBy(view.sort);
  const changeableOrder = shownOrder && shownOrder !== 'everyones' && orders[shownOrder].canChange
    ? shownOrder : null;
  const visibleItems = selectWatchlistItems(shownItems, view, today);
  // The order on screen, or else the ones to choose from.
  const helpable = changeableOrder ? [changeableOrder] : changeable;
  const toWatch = shownItems.filter((item) => !watched.watchedAt(item));
  // Two movies that have a place can be checked.
  const offersHelp = helpable.some((candidate) => (
    toWatch.length > 1 || toWatch.some((item) => !isPlacedIn(item, candidate))
  ));
  // The movies at the end that get a heading of their own.
  const lastItems = visibleItems.filter((item) => (
    shownOrder ? !isPlacedIn(item, shownOrder) : view.sort === 'release-soonest' && hasLeftTheaters(item)
  ));
  const currentItems = visibleItems.slice(0, visibleItems.length - lastItems.length);
  const movieListProps = { isRemoving, listHref, onRemove, showtimesEnabled, watched };

  const orderMessages = (
    <>
      <p aria-live="polite" className="sr-only">{announcement}</p>
      {order.error ? <Alert tone="error" className="mx-4 mb-4 sm:mx-6">{order.error}</Alert> : null}
    </>
  );

  if (helping) {
    return (
      <>
        {orderMessages}
        <HelpMeOrder
          canChange={orders[helping].canChange}
          editor={order}
          isToWatch={(item) => !watched.watchedAt(item)}
          items={watched.allItems}
          kind={kind}
          onClose={({ hasSaved, placedCount }) => {
            setHelping(null);
            if (placedCount > 0) {
              setAnnouncement(`Placed ${placedCount} ${placedCount === 1 ? 'movie' : 'movies'}.`);
            }
            // Shows the order that was worked out, also when the person stopped halfway.
            if (hasSaved && orders[helping].arranged) {
              onViewChange({ filter: 'all', show: 'to-watch', sort: SORT_FOR_ORDER[helping] });
            }
          }}
          onlyOwnerCanChangeOrder={onlyOwnerCanChangeOrder}
          onSkippedChange={setSkippedIds}
          order={helping}
          skippedIds={skippedIds}
          today={today}
        />
      </>
    );
  }

  if (arranging) {
    const rows = toOrderRows(shownItems, arranging);

    return (
      <>
        {orderMessages}
        <ArrangeList
          isArranged={orders[arranging].arranged}
          isSaving={order.isSaving}
          kind={kind}
          onChange={(change: OrderChange) => {
            setAnnouncement(describeOrderChange(rows, change));
            order.change(change, arranging);
            if (change.kind === 'clear') onStopArranging();
          }}
          onDone={onStopArranging}
          onHelp={() => startHelping(arranging)}
          onPlaceAll={() => {
            setAnnouncement('Placed every movie, soonest first.');
            order.placeAllSoonestFirst(today, arranging);
          }}
          order={arranging}
          rows={rows}
        />
      </>
    );
  }

  return (
    <>
      {orderMessages}
      {isAsking ? (
        <OrderQuestion
          onCancel={() => setAsksFor(null)}
          onChoose={asksFor === 'help' ? startHelping : startArranging}
          onlyOwnerCanChangeOrder={onlyOwnerCanChangeOrder}
        />
      ) : (
        <div
          ref={controlsRef}
          tabIndex={-1}
          role="group"
          aria-label="Sort and filter"
          className="flex flex-col gap-4 border-t border-line p-4 sm:px-6"
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Select
              label="Sort movies"
              value={view.sort}
              onChange={(event) => chooseSort(event.target.value)}
            >
              {offeredOrders(orders).map((offered) => (
                <option key={offered} value={SORT_FOR_ORDER[offered]}>
                  {kind === 'shared' ? ORDER_LABELS[offered] : 'Custom order'}
                </option>
              ))}
              <option value="added-newest">Date added: newest first</option>
              <option value="added-oldest">Date added: oldest first</option>
              <option value="release-soonest">Release date: soonest first</option>
              <option value="release-latest">Release date: latest first</option>
              <option value="title">Title: A–Z</option>
              {/* Last, so that the arrow keys reach every sort without starting an order. */}
              {startable.length > 0 ? (
                <option value={NEW_ORDER}>{startable.length > 1 ? 'Arrange this list…' : 'Make my order'}</option>
              ) : null}
            </Select>
            <Select
              label="Filter movies"
              value={view.filter}
              onChange={(event) => onViewChange({ ...view, filter: event.target.value as WatchlistView['filter'] })}
            >
              <option value="all">All</option>
              <option value="upcoming">Upcoming</option>
              <option value="released">Released</option>
            </Select>
          </div>
          {changeableOrder || offersHelp || tonightButton ? (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              {changeableOrder ? (
                <Button
                  className="w-full sm:w-auto"
                  onClick={() => onStartArranging(changeableOrder)}
                >
                  Change order
                </Button>
              ) : null}
              {offersHelp ? (
                <Button
                  className="w-full sm:w-auto"
                  onClick={() => (helpable.length > 1 ? setAsksFor('help') : startHelping(helpable[0]))}
                >
                  Help me order
                </Button>
              ) : null}
              {tonightButton}
            </div>
          ) : null}
          {shownOrder === 'list' && onlyOwnerCanChangeOrder && !orders.list.canChange ? (
            <p className="text-sm text-muted">The same for everyone. Only the list’s owner can change it.</p>
          ) : null}
          {shownOrder === 'everyones' && everyonesOrder ? (
            <p className="text-sm text-muted">
              {`Made from ${everyonesOrder.orderCount} of ${everyonesOrder.peopleCount} people’s orders`}
            </p>
          ) : null}
        </div>
      )}

      {currentItems.length > 0 ? (
        <WatchlistMovies {...movieListProps} className="px-4 sm:px-6" items={currentItems} />
      ) : null}
      {lastItems.length > 0 ? (
        <WatchlistMovies
          {...movieListProps}
          className="px-4 sm:px-6"
          heading={shownOrder ? 'Not placed yet' : 'Left theaters'}
          items={lastItems}
        />
      ) : null}
      {visibleItems.length === 0 ? (
        <div className="border-t border-line">
          <EmptyState
            className="border-0!"
            headingLevel={3}
            title="No movies match this filter"
            description="Choose All to see every movie you still have to watch."
            action={
              <Button onClick={() => onViewChange({ ...view, filter: 'all' })}>Clear filter</Button>
            }
          />
        </div>
      ) : null}
      {view.filter !== 'all' ? (
        <p className="border-t border-line p-4 text-sm text-muted sm:px-6">
          A movie counts as released from its release date. Movies with no release date only show under All.
        </p>
      ) : null}
    </>
  );
}
