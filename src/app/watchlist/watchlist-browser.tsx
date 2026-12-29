import type { WatchlistItem, WatchlistKind } from '../../lib/watchlist';
import {
  hasLeftTheaters,
  selectWatchlistItems,
  type WatchlistView,
} from '../../lib/watchlist-view';
import { Button, EmptyState, Select } from '../ui';
import { useLocalToday } from './use-local-today';
import type { WatchedMoviesState } from './use-watched-movies';
import { WatchedEmptyState, WatchlistMovies } from './watchlist-movies';

/** The movies of one list, with its sort and filter. Goes inside a flush card. */
export function WatchlistBrowser({
  isArranged,
  isRemoving,
  kind,
  listHref,
  onRemove,
  onViewChange,
  showtimesEnabled,
  view,
  watched,
}: {
  /** Whether the list has an order of its own. */
  isArranged: boolean;
  isRemoving(item: WatchlistItem): boolean;
  kind: WatchlistKind;
  listHref: string;
  /** Leave out when the person cannot change the list. */
  onRemove?(item: WatchlistItem): void;
  onViewChange(view: WatchlistView): void;
  showtimesEnabled?: boolean;
  view: WatchlistView;
  watched: WatchedMoviesState;
}) {
  const today = useLocalToday();
  const shownItems = watched.itemsFor(view.show);

  if (shownItems.length === 0) {
    return <WatchedEmptyState className="border-t border-line" show={view.show} />;
  }

  // Watched keeps its own order, most recently watched first.
  if (view.show === 'watched') {
    return (
      <WatchlistMovies
        className="px-4 sm:px-6"
        isRemoving={isRemoving}
        items={shownItems}
        listHref={listHref}
        onRemove={onRemove}
        watched={watched}
      />
    );
  }

  const visibleItems = selectWatchlistItems(shownItems, view, today);
  // The movies at the end that get a heading of their own.
  const lastItems = visibleItems.filter((item) => (
    view.sort === 'custom' ? !item.listPlace : view.sort === 'release-soonest' && hasLeftTheaters(item)
  ));
  const currentItems = visibleItems.slice(0, visibleItems.length - lastItems.length);
  const movieListProps = { isRemoving, listHref, onRemove, showtimesEnabled, watched };

  return (
    <>
      <div className="flex flex-col gap-4 border-t border-line p-4 sm:px-6">
        <div className="grid gap-4 sm:grid-cols-2">
          <Select
            label="Sort movies"
            value={view.sort}
            onChange={(event) => onViewChange({ ...view, sort: event.target.value as WatchlistView['sort'] })}
          >
            {isArranged ? (
              <option value="custom">{kind === 'shared' ? 'List order' : 'Custom order'}</option>
            ) : null}
            <option value="added-newest">Date added: newest first</option>
            <option value="added-oldest">Date added: oldest first</option>
            <option value="release-soonest">Release date: soonest first</option>
            <option value="release-latest">Release date: latest first</option>
            <option value="title">Title: A–Z</option>
          </Select>
          <Select
            label="Filter movies"
            value={view.filter}
            onChange={(event) => onViewChange({ ...view, filter: event.target.value as WatchlistView['filter'] })}
            hint={view.filter === 'all'
              ? undefined
              : 'A movie counts as released from its release date. Movies with no release date only show under All.'}
          >
            <option value="all">All</option>
            <option value="upcoming">Upcoming</option>
            <option value="released">Released</option>
          </Select>
        </div>
      </div>

      {currentItems.length > 0 ? (
        <WatchlistMovies {...movieListProps} className="px-4 sm:px-6" items={currentItems} />
      ) : null}
      {lastItems.length > 0 ? (
        <WatchlistMovies
          {...movieListProps}
          className="px-4 sm:px-6"
          heading={view.sort === 'custom' ? 'Not placed yet' : 'Left theaters'}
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
    </>
  );
}
