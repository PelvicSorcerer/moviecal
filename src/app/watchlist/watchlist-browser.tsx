import type { WatchlistItem } from '../../lib/watchlist';
import {
  countLeftTheaters,
  selectWatchlistItems,
  THEATRICAL_RUN_DAYS,
  type WatchlistView,
} from '../../lib/watchlist-view';
import { Button, EmptyState, Select } from '../ui';
import { useLocalToday } from './use-local-today';
import type { WatchedMoviesState } from './use-watched-movies';
import { WatchedEmptyState, WatchlistMovies } from './watchlist-movies';

/** The movies of one list, with its sort and filter. Goes inside a flush card. */
export function WatchlistBrowser({
  isRemoving,
  listHref,
  onRemove,
  onViewChange,
  showtimesEnabled,
  view,
  watched,
}: {
  isRemoving(item: WatchlistItem): boolean;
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
  const leftTheatersCount = countLeftTheaters(shownItems, view, today);
  const showLeftTheatersButton = (
    <Button onClick={() => onViewChange({ ...view, sort: 'release-latest' })}>
      Show latest first
    </Button>
  );

  return (
    <>
      <div className="flex flex-col gap-4 border-t border-line p-4 sm:px-6">
        <div className="grid gap-4 sm:grid-cols-2">
          <Select
            label="Sort movies"
            value={view.sort}
            onChange={(event) => onViewChange({ ...view, sort: event.target.value as WatchlistView['sort'] })}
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

        {visibleItems.length > 0 && leftTheatersCount > 0 ? (
          <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-muted">
              {leftTheatersCount === 1
                ? '1 movie is left out because it has'
                : `${leftTheatersCount} movies are left out because they have`}
              {` probably left theaters (released more than ${THEATRICAL_RUN_DAYS} days ago).`}
            </p>
            <div className="shrink-0">{showLeftTheatersButton}</div>
          </div>
        ) : null}
      </div>

      {visibleItems.length > 0 ? (
        <WatchlistMovies
          className="px-4 sm:px-6"
          isRemoving={isRemoving}
          items={visibleItems}
          listHref={listHref}
          onRemove={onRemove}
          showtimesEnabled={showtimesEnabled}
          watched={watched}
        />
      ) : (
        <div className="border-t border-line">
          {leftTheatersCount > 0 ? (
            <EmptyState
              className="border-0!"
              headingLevel={3}
              title="These movies have probably left theaters"
              description={`Soonest first leaves out movies released more than ${THEATRICAL_RUN_DAYS} days ago. Latest first includes them.`}
              action={showLeftTheatersButton}
            />
          ) : (
            <EmptyState
              className="border-0!"
              headingLevel={3}
              title="No movies match this filter"
              description="Choose All to see every movie you still have to watch."
              action={
                <Button onClick={() => onViewChange({ ...view, filter: 'all' })}>Clear filter</Button>
              }
            />
          )}
        </div>
      )}
    </>
  );
}
