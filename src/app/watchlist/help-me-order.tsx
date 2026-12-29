import { useEffect, useEffectEvent, useId, useRef, type ReactNode } from 'react';

import type { ChangeableOrder, ItemInList, WatchlistKind } from '../../lib/watchlist';
import { nextInPlacing, withoutLastAnswer, type PlacingAnswer } from '../../lib/watchlist/placing-questions';
import { getMoviePosterUrl } from '../movie-poster';
import { Button, EmptyState } from '../ui';
import { cx } from '../ui/cx';
import { MOST_PICKED, useHelpMeOrder, type HelpStep } from './use-help-me-order';
import type { ListOrderEditor } from './use-list-order';

const AUDIENCES: Record<ChangeableOrder, string> = {
  list: 'Everyone on the list sees this order.',
  own: 'Only you see this order.',
};

/** What was pressed to get here is gone, so the focus comes to it, with room for what is below it. */
function StepHeading({ children, className }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
    ref.current?.scrollIntoView?.({ block: 'start' });
  }, []);

  return (
    <h4 ref={ref} tabIndex={-1} className={cx('scroll-mt-20 text-lg font-semibold text-ink', className)}>
      {children}
    </h4>
  );
}

/** As wide as it can be. The title is always beside it. */
function Poster({ posterPath }: { posterPath: string | null }) {
  const source = getMoviePosterUrl(posterPath, 'medium');
  const className = 'aspect-2/3 w-full rounded-md bg-subtle object-cover';

  return source ? <img src={source} alt="" className={className} /> : (
    <span
      aria-hidden="true"
      className={`${className} flex items-center justify-center border border-line p-1 text-xs text-muted`}
    >
      No poster
    </span>
  );
}

/** Step 1: a grid of the movies without a place. */
function PickMovies({
  audience,
  movies,
  onStart,
  onToggle,
  picked,
}: {
  audience?: string;
  movies: ItemInList[];
  onStart(): void;
  onToggle(id: string): void;
  picked: string[];
}) {
  const count = picked.length;

  return (
    <>
      <div className="flex flex-col gap-1 px-4 pt-4 sm:px-6">
        <StepHeading>{`Pick up to ${MOST_PICKED} movies`}</StepHeading>
        <p className="text-sm text-muted">
          We’ll ask which you’d rather watch, two at a time.{audience ? ` ${audience}` : ''}
        </p>
      </div>
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(6rem,1fr))] gap-x-4 gap-y-5 p-4 sm:grid-cols-[repeat(auto-fill,minmax(8rem,1fr))] sm:px-6">
        {movies.map(({ id, movie }) => {
          const isPicked = picked.includes(id);

          return (
            <li key={id}>
              {/* An outline and a word. A circle or a check mark would look like marking it as watched. */}
              <button
                type="button"
                aria-pressed={isPicked}
                disabled={!isPicked && count === MOST_PICKED}
                className="flex w-full flex-col gap-3 rounded-lg p-1 text-center disabled:cursor-not-allowed disabled:opacity-40"
                onClick={() => onToggle(id)}
              >
                <span className={cx('relative block w-full rounded-md', isPicked && 'ring-4 ring-accent ring-offset-2')}>
                  <Poster posterPath={movie.posterPath} />
                  {isPicked ? (
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-0 bottom-0 rounded-b-md bg-accent py-1.5 text-sm font-semibold text-white"
                    >
                      Picked
                    </span>
                  ) : null}
                </span>
                <span className="w-full text-sm font-medium text-ink [overflow-wrap:anywhere]">{movie.title}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <div className="sticky bottom-0 rounded-b-xl border-t border-line bg-surface p-4 sm:px-6">
        <Button variant="primary" fullWidth className="sm:w-auto" disabled={count === 0} onClick={onStart}>
          {count === 0 ? 'Start' : count === 1 ? 'Start with this one' : `Start with these ${count}`}
        </Button>
      </div>
    </>
  );
}

/** Step 2: "Which would you rather watch?" */
function Question({
  notice,
  onAnswer,
  onGoBack,
  pickedCount,
  step,
}: {
  notice: string | null;
  onAnswer(answer: PlacingAnswer): void;
  onGoBack(): void;
  pickedCount: number;
  step: Extract<HelpStep, { kind: 'asking' | 'working' }>;
}) {
  const hintId = useId();
  const isWorking = step.kind === 'working';
  const { turn } = step;
  // While the last answer is being saved, the question it answered stays, so that nothing moves.
  const asked = turn && nextInPlacing(turn.questions).change ? withoutLastAnswer(turn.questions) : turn?.questions;
  const other = asked && nextInPlacing(asked).other;

  if (!turn || !asked || !other) {
    return <div className="p-4 sm:px-6"><StepHeading>One moment…</StepHeading></div>;
  }

  const { movie } = asked;
  const answers = [['movie', movie], ['other', other]] as const;
  // The second click of a double click would answer the next question.
  const answerOnce = (answer: PlacingAnswer) => (event: { detail: number }) => {
    if (event.detail < 2) onAnswer(answer);
  };

  return (
    <div className="mx-auto flex max-w-lg flex-col items-center gap-4 p-4 text-center sm:px-6">
      {/* A new question is a new heading, which takes the focus and is read out. */}
      <StepHeading key={`${movie.id} ${other.id}`} className="text-xl!">
        Which would you rather watch?
        <span className="sr-only">{` ${movie.movie.title} or ${other.movie.title}?`}</span>
      </StepHeading>
      <p aria-live="polite" className="text-sm text-muted empty:hidden">{notice}</p>
      <div className="grid w-full grid-cols-2 gap-3 sm:gap-4">
        {answers.map(([answer, item]) => (
          <button
            key={answer}
            type="button"
            // Not `disabled`, which would drop the focus.
            aria-disabled={isWorking || undefined}
            className="flex flex-col gap-3 rounded-xl border border-line-strong bg-surface p-3 transition-colors hover:bg-subtle aria-disabled:opacity-60"
            onClick={answerOnce(answer)}
          >
            <Poster posterPath={item.movie.posterPath} />
            <span className="w-full font-semibold text-ink [overflow-wrap:anywhere]">{item.movie.title}</span>
          </button>
        ))}
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        <Button aria-describedby={hintId} aria-disabled={isWorking || undefined} onClick={answerOnce('cantChoose')}>
          I can’t choose
        </Button>
        <span id={hintId} hidden>{`Puts ${movie.movie.title} right after ${other.movie.title}`}</span>
        {asked.answers.length > 0 || turn.previous ? (
          <Button variant="quiet" aria-disabled={isWorking || undefined} onClick={onGoBack}>
            Previous question
          </Button>
        ) : null}
      </div>
      <p role="status" className="text-sm text-muted">
        {isWorking ? 'Saving…' : pickedCount > 1 ? `Movie ${pickedCount - turn.queue.length} of ${pickedCount}` : null}
      </p>
    </div>
  );
}

/** Works out an order by asking about two movies at a time. Goes where the list was. */
export function HelpMeOrder({
  canChange,
  editor,
  isToWatch,
  items,
  kind,
  onClose,
  onlyOwnerCanChangeOrder,
  order,
}: {
  /** Whether the person can still change this order. */
  canChange: boolean;
  editor: Pick<ListOrderEditor, 'readLatest' | 'saveAndWait'>;
  isToWatch(item: ItemInList): boolean;
  items: ItemInList[];
  kind: WatchlistKind;
  /** With how many movies got a place, and whether one is still being saved. */
  onClose(result: { isSaving: boolean; placedCount: number }): void;
  onlyOwnerCanChangeOrder: boolean;
  order: ChangeableOrder;
}) {
  const helper = useHelpMeOrder({ editor, isToWatch, items, order });
  const { picked, placedIds, step } = helper;
  const isReadOnly = !canChange || step.kind === 'read-only';
  const isPicking = step.kind === 'picking';
  const close = () => onClose({
    isSaving: step.kind === 'working' && step.turn !== null, placedCount: placedIds.length,
  });
  const onFinished = useEffectEvent(close);

  useEffect(() => {
    if (step.kind === 'finished') onFinished();
  }, [step.kind]);

  function content() {
    if (isReadOnly) {
      const reason = order === 'list' && onlyOwnerCanChangeOrder
        ? 'Only the list’s owner can change the list order now. You can still make an order of your own.' : '';
      const outcome = placedIds.length > 0 ? 'Movies you already placed keep their place.' : '';

      return (
        <div className="flex flex-col gap-1 p-4 sm:px-6">
          <StepHeading key="read-only">You can’t change this order any more</StepHeading>
          <p className="text-sm text-muted">{`${reason} ${outcome}`.trim()}</p>
        </div>
      );
    }

    switch (step.kind) {
      case 'finished':
        return null;
      case 'picking':
        return helper.waiting.length > 0 ? (
          <PickMovies
            audience={kind === 'shared' ? AUDIENCES[order] : undefined}
            movies={helper.waiting}
            onStart={helper.start}
            onToggle={helper.toggle}
            picked={picked}
          />
        ) : (
          <EmptyState
            className="border-0!"
            headingLevel={4}
            title="Every movie has a place"
            description="Choose “Change order” on the list to move them."
          />
        );
      case 'not-saved': {
        const { title } = step.turn.questions.movie.movie;

        return (
          <div className="flex flex-col items-start gap-3 p-4 sm:px-6">
            <StepHeading key="not-saved">We couldn’t save the place</StepHeading>
            <p className="text-sm text-muted">
              {`The new place of ${title} isn’t saved yet.${placedIds.length > 0 ? ' Movies you placed before it are.' : ''}`}
            </p>
            <Button variant="primary" onClick={helper.tryAgain}>Try again</Button>
          </div>
        );
      }
      default:
        return (
          <Question
            notice={helper.notice}
            onAnswer={helper.answer}
            onGoBack={helper.goBack}
            pickedCount={picked.length}
            step={step}
          />
        );
    }
  }

  return (
    <div className="border-t border-line">
      <div className="flex items-center justify-between gap-4 border-b border-line px-4 py-3 sm:px-6">
        <h3 className="font-semibold text-ink">Help me order</h3>
        <Button onClick={close}>{isReadOnly ? 'Close' : isPicking ? 'Cancel' : 'Stop'}</Button>
      </div>
      {content()}
    </div>
  );
}
