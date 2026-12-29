import { describeTotals } from '../../../lib/watchlist-vote/ballot';
import {
  crossOut, isCrossedOut, lastIn, leftIn, personIn, undoCrossingOut, type CrossingOut,
} from '../../../lib/watchlist-vote/crossing-out';
import { inWords } from '../../friends/plans/plan-words';
import { MoviePoster } from '../../movie-poster';
import { Button } from '../../ui';
import { cx } from '../../ui/cx';
import { once } from '../help-me-order';
import type { TonightsVote } from './tonights-vote';
import { Actions, Heading } from './vote-parts';

const ROW = 'flex w-full items-center gap-4 px-4 py-3 text-left text-sm sm:px-6';

/**
 * Takes the place of a vote's result while people cross movies out. Leaving it forgets
 * what was crossed out.
 */
export function CrossOut({ crossing, onChange, onClose, tonight }: {
  crossing: CrossingOut;
  onChange: (crossing: CrossingOut) => void;
  /** Back to the result, also once the last movie is tonight's pick. */
  onClose: () => void;
  tonight: TonightsVote;
}) {
  const last = lastIn(crossing);
  const left = leftIn(crossing);

  /** Stays here with the reason if it couldn't be saved. */
  async function choose(tmdbId: number) {
    if (tonight.isBusy) return;

    await tonight.choose(tmdbId);
    if (tonight.pick?.movie.tmdbId === tmdbId && tonight.message === null) onClose();
  }

  return (
    <>
      <div className="p-4 sm:p-6">
        <Heading detail={last ? 'This is the one left.' : `${left.length} movies left`}>
          {last ? last.offered.movie.title : `${personIn(crossing).name ?? 'Next person'}, cross one out`}
          <span className="sr-only">
            {last ? ' is the one left' : `. Left: ${inWords(left.map(({ offered }) => offered.movie.title))}`}
          </span>
        </Heading>
      </div>
      <ul className="divide-y divide-line border-t border-line">
        {crossing.entries.map(({ offered: { movie }, total }) => {
          const isOut = isCrossedOut(crossing, total.tmdbId);
          const content = (
            <>
              <span aria-hidden="true" className={cx(isOut && 'opacity-50')}>
                <MoviePoster posterPath={movie.posterPath} title={movie.title} />
              </span>
              <span className="flex min-w-0 flex-1 flex-col items-start gap-1 [overflow-wrap:anywhere]">
                {isOut ? <span className="sr-only">Crossed out:</span> : null}{' '}
                <span className={cx('text-base font-semibold', isOut ? 'text-muted line-through' : 'text-ink')}>
                  {movie.title}
                </span>{' '}
                <span className={cx('text-muted', isOut && 'line-through')}>{describeTotals(total)}</span>
              </span>
            </>
          );

          return (
            <li key={total.tmdbId}>
              {isOut || last ? <div className={ROW}>{content}</div> : (
                <button
                  type="button"
                  className={cx(ROW, 'cursor-pointer hover:bg-subtle')}
                  // The second click of a double click isn't the next person's turn.
                  onClick={once(() => onChange(crossOut(crossing, total.tmdbId)))}
                >
                  <span className="sr-only">Cross out</span>{' '}
                  {content}
                  <span
                    aria-hidden="true"
                    className="flex size-8 shrink-0 items-center justify-center rounded-full border border-line-strong text-lg text-accent"
                  >
                    ×
                  </span>
                </button>
              )}
            </li>
          );
        })}
      </ul>
      <Actions>
        {last ? (
          <Button
            variant="primary"
            aria-disabled={tonight.isBusy || undefined}
            onClick={once(() => void choose(last.total.tmdbId))}
          >
            Watch this one
          </Button>
        ) : null}
        {crossing.crossedOut.length > 0 ? (
          <Button
            aria-disabled={tonight.isBusy || undefined}
            onClick={once(() => { if (!tonight.isBusy) onChange(undoCrossingOut(crossing)); })}
          >
            Undo{' '}
            <span className="sr-only">the last one crossed out</span>
          </Button>
        ) : null}
        <Button variant="quiet" onClick={once(onClose)}>Back to the result</Button>
      </Actions>
    </>
  );
}
