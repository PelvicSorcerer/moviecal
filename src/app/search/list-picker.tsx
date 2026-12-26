import type { WatchlistSummary } from '../../lib/watchlist';
import { Button, type ButtonProps } from '../ui';
import type { MovieListsState } from './use-movie-lists';

interface PickerMovie {
  title: string;
  tmdbId: number;
}

/** One checkbox per list. A tick saves straight away. */
export function ListChoices({
  id,
  lists,
  movie,
  watchlists,
}: {
  id: string;
  lists: MovieListsState;
  movie: PickerMovie;
  /** The lists the person can change. */
  watchlists: WatchlistSummary[];
}) {
  return (
    <fieldset id={id} className="border-t border-line pt-3">
      <legend className="sr-only">Lists for {movie.title}</legend>
      <ul className="flex flex-col sm:flex-row sm:flex-wrap sm:gap-x-4">
        {watchlists.map((watchlist) => {
          const onList = lists.isOnList(movie.tmdbId, watchlist.id);
          const isSaving = lists.isSaving(movie.tmdbId, watchlist.id);

          return (
            <li key={watchlist.id} className="min-w-0">
              <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2 py-2 text-ink hover:bg-subtle">
                {/* While saving it shows the new choice. Not disabled, to keep the focus. */}
                <input
                  type="checkbox"
                  className="size-5 shrink-0 accent-accent"
                  checked={isSaving ? !onList : onList}
                  aria-disabled={isSaving || undefined}
                  onChange={() => void lists.setOnList(movie.tmdbId, watchlist, !onList)}
                />
                <span className="min-w-0 [overflow-wrap:anywhere]">{watchlist.name}</span>
              </label>
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
}

/**
 * Changes which lists a movie is on. With one list to change it adds or removes
 * at once; with more it opens and closes `ListChoices`.
 */
export function ListButton({
  choicesId,
  isChoosing,
  isOnAList,
  lists,
  movie,
  onChoosingChange,
  removeLabel = 'Remove',
  variant,
  watchlists,
  ...props
}: Pick<ButtonProps, 'className' | 'fullWidth' | 'variant'> & {
  choicesId: string;
  isChoosing: boolean;
  /** Any list, including ones the person can only view. */
  isOnAList: boolean;
  lists: MovieListsState;
  movie: PickerMovie;
  onChoosingChange(isChoosing: boolean): void;
  removeLabel?: string;
  /** The lists the person can change. At least one. */
  watchlists: WatchlistSummary[];
}) {
  if (watchlists.length === 1) {
    const [onlyList] = watchlists;
    const onList = lists.isOnList(movie.tmdbId, onlyList.id);
    const isSaving = lists.isSaving(movie.tmdbId, onlyList.id);

    return (
      <Button
        {...props}
        variant={onList ? 'quiet' : variant}
        aria-disabled={isSaving || undefined}
        onClick={() => void lists.setOnList(movie.tmdbId, onlyList, !onList)}
      >
        {isSaving
          ? onList ? 'Removing…' : 'Adding…'
          : onList ? removeLabel : `Add to ${onlyList.name}`}
      </Button>
    );
  }

  return (
    <Button
      {...props}
      variant={variant}
      aria-expanded={isChoosing}
      aria-controls={isChoosing ? choicesId : undefined}
      onClick={() => onChoosingChange(!isChoosing)}
    >
      {isChoosing ? 'Done' : isOnAList ? 'Change lists' : 'Add to a list'}
    </Button>
  );
}
