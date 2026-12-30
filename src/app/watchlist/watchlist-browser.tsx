import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react';

import type {
  ChangeableOrder,
  EveryonesOrderState,
  WatchlistItem,
  WatchlistKind,
} from '../../lib/watchlist';
import { describeOrderChange, toOrderRows, type OrderChange } from '../../lib/watchlist/arrange';
import { isPlacedIn } from '../../lib/watchlist/list-order';
import { buildOrderMenu, nameOrder } from '../../lib/watchlist/order-menu';
import {
  orderShownBy,
  selectWatchlistItems,
  soonestGroup,
  SORT_FOR_ORDER,
  WATCHLIST_FILTERS,
  type OrderStates,
  type WatchlistView,
} from '../../lib/watchlist-view';
import { Alert, Button, EmptyState, Menu, MenuGroup, MenuItem } from '../ui';
import { ArrangeList } from './arrange-list';
import { HelpMeOrder } from './help-me-order';
import { OrderQuestion } from './order-question';
import type { ListOrderEditor } from './use-list-order';
import { useLocalToday } from './use-local-today';
import type { WatchedMoviesState } from './use-watched-movies';
import { WatchedEmptyState, WatchlistMovies } from './watchlist-movies';

const DATE_AND_TITLE_SORTS = [
  ['added-newest', 'Date added: newest first'],
  ['added-oldest', 'Date added: oldest first'],
  ['release-soonest', 'Release date: soonest first'],
  ['release-latest', 'Release date: latest first'],
  ['title', 'Title: A–Z'],
] as const;

const FILTER_LABELS: Record<WatchlistView['filter'], string> = {
  all: 'All',
  upcoming: 'Upcoming',
  released: 'Released',
};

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
  const sortRef = useRef<HTMLButtonElement>(null);
  /** What the question "Who is this order for?" was asked for, while it is on screen. */
  const [asksFor, setAsksFor] = useState<'arranging' | 'help' | null>(null);
  /** The order that Help me order is working on. */
  const [helping, setHelping] = useState<ChangeableOrder | null>(null);
  /** Movies skipped there. They aren't suggested again until the page is opened again. */
  const [skippedIds, setSkippedIds] = useState<string[]>([]);
  const changeable = (['list', 'own'] as const).filter((candidate) => orders[candidate].canChange);

  // Otherwise they would be there again on the way back from Watched.
  if (view.show !== 'to-watch' && (asksFor || helping)) {
    setAsksFor(null);
    setHelping(null);
  }

  // With one possible answer there is nothing to ask.
  const isAsking = asksFor !== null && !arranging && changeable.length > 1;
  const hidesControls = arranging !== null || helping !== null || isAsking;
  const hadNoControls = useRef(false);

  // The button that ended it is gone, so the focus goes to what took its place.
  useEffect(() => {
    if (hadNoControls.current && !hidesControls) sortRef.current?.focus({ preventScroll: true });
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

  const watchedNote = kind === 'shared' ? (
    <p className="px-4 pb-4 text-sm text-muted sm:px-6">Only you can see what you’ve watched.</p>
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
  const visibleItems = selectWatchlistItems(shownItems, view, today);
  const menu = buildOrderMenu({
    everyonesOrder,
    kind,
    onlyOwnerCanChangeOrder,
    orders,
    sort: view.sort,
    toWatch: shownItems.filter((item) => !watched.watchedAt(item)),
  });
  const { change, help, make } = menu;
  const sortLabel = shownOrder
    ? nameOrder(shownOrder, kind) : DATE_AND_TITLE_SORTS.find(([sort]) => sort === view.sort)?.[1];
  /** The heading a movie goes under, for the ones at the end. */
  function headingFor(item: WatchlistItem): string | null {
    if (shownOrder) return isPlacedIn(item, shownOrder) ? null : 'Not placed yet';
    if (view.sort !== 'release-soonest') return null;

    return { current: null, elsewhere: 'No showtimes found nearby', left: 'Left theaters' }[soonestGroup(item, today)];
  }

  // In the order they come in, because the movies are already sorted this way.
  const headings = [...new Set(visibleItems.map(headingFor))];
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
        <div className="flex flex-wrap items-center justify-between gap-x-2 px-4 pb-2 sm:px-6">
          <Menu
            buttonRef={sortRef}
            variant="quiet"
            className="-mx-2 px-2! text-left!"
            label={
              <span className="min-w-0">
                <span className="sr-only">Sort and filter:</span>
                {' '}
                {sortLabel}
                {view.filter === 'all' ? null : ` · ${FILTER_LABELS[view.filter]}`}
              </span>
            }
          >
            {menu.shown.length > 0 ? (
              <MenuGroup label="Orders">
                {menu.shown.map(({ note, order: shown }) => (
                  <MenuItem
                    key={shown}
                    checked={shown === shownOrder}
                    detail={note}
                    onSelect={() => onViewChange({ ...view, sort: SORT_FOR_ORDER[shown] })}
                  >
                    {nameOrder(shown, kind)}
                  </MenuItem>
                ))}
                {make ? <MenuItem onSelect={() => startArranging(make.order)}>{make.label}</MenuItem> : null}
              </MenuGroup>
            ) : null}
            {change || help ? (
              <MenuGroup label="Change the order">
                {change ? (
                  <MenuItem onSelect={() => (change.order ? startArranging(change.order) : setAsksFor('arranging'))}>
                    {change.label}
                  </MenuItem>
                ) : null}
                {help ? (
                  <MenuItem onSelect={() => (help.order ? startHelping(help.order) : setAsksFor('help'))}>
                    {help.label}
                  </MenuItem>
                ) : null}
              </MenuGroup>
            ) : null}
            <MenuGroup label="Sort by">
              {DATE_AND_TITLE_SORTS.map(([sort, label]) => (
                <MenuItem key={sort} checked={sort === view.sort} onSelect={() => onViewChange({ ...view, sort })}>
                  {label}
                </MenuItem>
              ))}
            </MenuGroup>
            <MenuGroup label="Show" showLabel>
              {WATCHLIST_FILTERS.map((filter) => (
                <MenuItem
                  key={filter}
                  checked={filter === view.filter}
                  onSelect={() => onViewChange({ ...view, filter })}
                >
                  {FILTER_LABELS[filter]}
                </MenuItem>
              ))}
            </MenuGroup>
          </Menu>
          {tonightButton}
        </div>
      )}

      {headings.map((heading) => (
        <WatchlistMovies
          {...movieListProps}
          key={heading ?? ''}
          className="px-4 sm:px-6"
          heading={heading ?? undefined}
          items={visibleItems.filter((item) => headingFor(item) === heading)}
        />
      ))}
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
