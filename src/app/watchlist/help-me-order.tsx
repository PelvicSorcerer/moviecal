import { useEffect, useId, useRef, type ReactNode } from 'react';

import type { ChangeableOrder, ItemInList, WatchlistKind } from '../../lib/watchlist';
import type { OrderRows } from '../../lib/watchlist/arrange';
import { ROUND_SIZE } from '../../lib/watchlist/order-rounds';
import {
  mostQuestionsFor,
  nextInPlacing,
  withoutLastAnswer,
  type PlacingAnswer,
} from '../../lib/watchlist/placing-questions';
import { getMoviePosterUrl } from '../movie-poster';
import { Badge, Button, EmptyState } from '../ui';
import { cx } from '../ui/cx';
import { AboutMovie } from './about-movie';
import { useHelpMeOrder, type HelpStep } from './use-help-me-order';
import type { ListOrderEditor } from './use-list-order';

const AUDIENCES: Record<ChangeableOrder, string> = {
  list: 'Everyone on the list sees this order.',
  own: 'Only you see this order.',
};

/** The second click of a double click would answer the next question. */
export const once = (action: () => void) => (event: { detail: number }) => {
  if (event.detail < 2) action();
};

/** What was pressed to get here is gone, so the focus comes to it, with room for what is below it. */
export function StepHeading({ children, className }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
    ref.current?.scrollIntoView?.({ block: 'start' });
  }, []);

  return (
    <h4 ref={ref} tabIndex={-1} className={cx('scroll-mt-36 text-lg font-semibold text-ink', className)}>
      {children}
    </h4>
  );
}

/** How much of the list has a place. */
function Progress({ placed, waiting }: OrderRows) {
  const total = placed.length + waiting.length;

  return (
    <div className="flex flex-col gap-1.5 px-4 pt-4 sm:px-6">
      <p className="text-sm text-muted">{`${placed.length} of ${total} placed`}</p>
      <div aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-subtle">
        <div className="h-full rounded-full bg-accent" style={{ width: `${(100 * placed.length) / Math.max(total, 1)}%` }} />
      </div>
    </div>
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
        <StepHeading>{`Pick up to ${ROUND_SIZE} movies`}</StepHeading>
        <p className="text-sm text-muted">
          {picked.length > 0 ? 'Start with these, or press any to swap it. ' : ''}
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
                disabled={!isPicked && count === ROUND_SIZE}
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
export function Question({
  notice,
  onAnswer,
  onGoBack,
  onSkip,
  pickedCount = 1,
  step,
}: {
  notice: string | null;
  onAnswer(answer: PlacingAnswer): void;
  onGoBack(): void;
  /** Leave out for a movie that was just added, which can stop with the answers so far instead. */
  onSkip?(): void;
  pickedCount?: number;
  step: Extract<HelpStep, { kind: 'asking' | 'working' }>;
}) {
  const hintId = useId();
  const skipHintId = useId();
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
  const answerOnce = (answer: PlacingAnswer) => once(() => onAnswer(answer));
  // After "Skip" there is nothing to save.
  const isSaving = isWorking && asked !== turn.questions;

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
        {/* Below the cards, so that a press here never answers. */}
        {answers.map(([answer, item]) => (
          <AboutMovie key={`${answer} ${item.id}`} isDisabled={isWorking} movie={item.movie} />
        ))}
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        <Button aria-describedby={hintId} aria-disabled={isWorking || undefined} onClick={answerOnce('cantChoose')}>
          I can’t choose
        </Button>
        <span id={hintId} hidden>{`Puts ${movie.movie.title} right after ${other.movie.title}`}</span>
        {onSkip ? null : (
          <>
            <Button
              aria-describedby={skipHintId}
              aria-disabled={isWorking || undefined}
              onClick={answerOnce('closeEnough')}
            >
              That’s close enough
            </Button>
            <span id={skipHintId} hidden>{`Places ${movie.movie.title} with the answers so far`}</span>
          </>
        )}
        {turn.isPlaced || !onSkip ? null : (
          <>
            <Button
              className="[overflow-wrap:anywhere]"
              aria-describedby={skipHintId}
              aria-disabled={isWorking || undefined}
              onClick={once(onSkip)}
            >
              {`Skip ${movie.movie.title}`}
            </Button>
            <span id={skipHintId} hidden>Leaves it without a place for now</span>
          </>
        )}
        {asked.answers.length > 0 || turn.previous ? (
          <Button variant="quiet" aria-disabled={isWorking || undefined} onClick={onGoBack}>
            Previous question
          </Button>
        ) : null}
      </div>
      <p role="status" className="text-sm text-muted">
        {isSaving ? 'Saving…'
          : !onSkip ? `Question ${asked.answers.length + 1} of ${mostQuestionsFor(asked)}`
            : pickedCount > 1 ? `Movie ${pickedCount - turn.queue.length} of ${pickedCount} in this round` : null}
      </p>
    </div>
  );
}

const ORDINAL_ENDINGS: Partial<Record<Intl.LDMLPluralRule, string>> = { few: 'rd', one: 'st', two: 'nd' };
const ordinalRules = new Intl.PluralRules('en-US', { type: 'ordinal' });
export const toOrdinal = (value: number) => `${value}${ORDINAL_ENDINGS[ordinalRules.select(value)] ?? 'th'}`;

/** "Still the right way round?", for two neighbours in the order. */
function CheckPair({
  audience,
  notice,
  onAnswer,
  step: { check: { count, done, pair }, kind },
}: {
  audience?: string;
  notice: string | null;
  onAnswer(isSwap: boolean): void;
  step: Extract<HelpStep, { kind: 'checking' | 'saving-check' }>;
}) {
  const { lower, number, upper } = pair;
  const isSaving = kind === 'saving-check';

  return (
    <div className="mx-auto flex max-w-lg flex-col items-center gap-4 p-4 text-center sm:px-6">
      <StepHeading key={pair.key} className="text-xl!">
        Still the right way round?
        <span className="sr-only">{` ${upper.movie.title}, then ${lower.movie.title}`}</span>
      </StepHeading>
      {audience ? <p className="text-sm text-muted">{audience}</p> : null}
      <p aria-live="polite" className="text-sm text-muted empty:hidden">{notice}</p>
      <ol className="grid w-full grid-cols-2 gap-3 sm:gap-4">
        {[upper, lower].map(({ id, movie }, index) => (
          <li key={id} className={cx('flex flex-col gap-3 rounded-xl bg-subtle p-3', isSaving && 'opacity-60')}>
            <Poster posterPath={movie.posterPath} />
            <div className="flex flex-col gap-1">
              <p className="text-sm text-muted">{`Now ${toOrdinal(number + index)}`}</p>
              <p className="font-semibold text-ink [overflow-wrap:anywhere]">{movie.title}</p>
            </div>
            <div className="mt-auto"><AboutMovie isDisabled={isSaving} movie={movie} /></div>
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap justify-center gap-2">
        {([['Yes, keep it', false], ['Swap them', true]] as const).map(([label, isSwap]) => (
          <Button key={label} aria-disabled={isSaving || undefined} onClick={once(() => onAnswer(isSwap))}>
            {label}
          </Button>
        ))}
      </div>
      <p role="status" className="text-sm text-muted">
        {isSaving ? 'Saving…' : `Pair ${done + 1} of ${count}`}
      </p>
    </div>
  );
}

/** The order so far, with what this round changed, and the way to the next round. */
function RoundDone({
  audience,
  changedIds,
  isCheck,
  nextRoundSize,
  onClose,
  onNextRound,
  rows: { placed, waiting },
}: {
  audience?: string;
  /** The movies this round placed or swapped. */
  changedIds: string[];
  isCheck: boolean;
  /** How many movies or pairs another round would have. */
  nextRoundSize: number;
  onClose(): void;
  onNextRound(): void;
  rows: OrderRows;
}) {
  const progress = <span className="sr-only">{` ${placed.length} of ${placed.length + waiting.length} placed`}</span>;
  const waitingTitle = `Not placed yet (${waiting.length})`;
  const nextRound = waiting.length > 0 ? (nextRoundSize === 1 ? 'One more' : `Another ${nextRoundSize}`)
    : !isCheck ? 'Check the order'
      : nextRoundSize === 1 ? 'Check one more pair' : `Check ${nextRoundSize} more pairs`;

  return (
    <>
      <div className="flex flex-col gap-4 p-4 sm:px-6">
        {placed.length > 0 ? (
          <div>
            <StepHeading>{isCheck ? 'The order now' : 'The order so far'}{progress}</StepHeading>
            {audience ? <p className="text-sm text-muted">{audience}</p> : null}
            {isCheck && changedIds.length === 0 ? <p className="text-sm text-muted">Nothing changed.</p> : null}
            <ol className="mt-2">
              {placed.map(({ id, movie }, index) => (
                <li key={id} className="flex items-center gap-3 border-b border-line py-2">
                  <span className="w-7 shrink-0 text-right text-sm text-muted tabular-nums">{index + 1}</span>
                  <span className="w-11 shrink-0"><Poster posterPath={movie.posterPath} /></span>
                  <span className="min-w-0 flex-1 font-medium text-ink [overflow-wrap:anywhere]">{movie.title}</span>
                  {changedIds.includes(id) ? <Badge tone="accent">{isCheck ? 'Swapped' : 'New'}</Badge> : null}
                </li>
              ))}
            </ol>
          </div>
        ) : null}
        {waiting.length > 0 ? (
          <div>
            {placed.length > 0 ? <h4 className="text-lg font-semibold text-ink">{waitingTitle}</h4>
              : <StepHeading>{waitingTitle}</StepHeading>}
            <p className="text-sm text-muted">They wait below and come up in later rounds.</p>
          </div>
        ) : null}
      </div>
      <div className="sticky bottom-0 flex flex-wrap gap-2 rounded-b-xl border-t border-line bg-surface p-4 sm:px-6">
        {nextRoundSize > 0 ? (
          <Button variant="primary" className="w-full sm:w-auto" onClick={onNextRound}>{nextRound}</Button>
        ) : null}
        <Button variant="quiet" className="w-full sm:w-auto" onClick={onClose}>That’s enough for now</Button>
      </div>
    </>
  );
}

/** Works out an order by asking about two movies at a time, in rounds. Goes where the list was. */
export function HelpMeOrder({
  canChange,
  editor,
  isToWatch,
  items,
  kind,
  onClose,
  onlyOwnerCanChangeOrder,
  onSkippedChange,
  order,
  skippedIds,
  today,
}: {
  /** Whether the person can still change this order. */
  canChange: boolean;
  editor: Pick<ListOrderEditor, 'readLatest' | 'saveAndWait'>;
  isToWatch(item: ItemInList): boolean;
  /** The whole list. */
  items: ItemInList[];
  kind: WatchlistKind;
  /** With how many movies got a place, and whether anything was saved or still is being saved. */
  onClose(result: { hasSaved: boolean; placedCount: number }): void;
  onlyOwnerCanChangeOrder: boolean;
  onSkippedChange(ids: string[]): void;
  order: ChangeableOrder;
  /** Movies the person skipped since the page was opened. */
  skippedIds: string[];
  today: string;
}) {
  const helper = useHelpMeOrder({
    editor, isToWatch, items, onSkippedChange, order, skippedIds, today,
  });
  const { hasSaved, isCheck, picked, placedIds, rows, step } = helper;
  const isReadOnly = !canChange || step.kind === 'read-only';
  const isDone = step.kind === 'round-done';
  const isSaving = step.kind === 'saving-check'
    || (step.kind === 'working' && step.turn !== null && Boolean(nextInPlacing(step.turn.questions).change));
  const close = () => onClose({ hasSaved: hasSaved || isSaving, placedCount: placedIds.length });
  const audience = kind === 'shared' ? AUDIENCES[order] : undefined;
  const title = isDone ? (isCheck ? 'Check done' : 'Round done') : isCheck ? 'Check the order' : 'Help me order';
  const closeLabel = isReadOnly ? 'Close'
    : isDone || (step.kind === 'picking' && hasSaved) ? 'Done'
      : step.kind === 'picking' ? 'Cancel' : 'Stop';

  function content() {
    if (isReadOnly) {
      const reason = order === 'list' && onlyOwnerCanChangeOrder
        ? 'Only the list’s owner can change the list order now. You can still make an order of your own.' : '';
      const outcome = hasSaved ? 'Movies you already placed keep their place.' : '';

      return (
        <div className="flex flex-col gap-1 p-4 sm:px-6">
          <StepHeading key="read-only">You can’t change this order any more</StepHeading>
          <p className="text-sm text-muted">{`${reason} ${outcome}`.trim()}</p>
        </div>
      );
    }

    switch (step.kind) {
      case 'round-done':
        return (
          <RoundDone
            audience={audience}
            changedIds={helper.roundIds}
            isCheck={isCheck}
            nextRoundSize={helper.nextRoundSize}
            onClose={close}
            onNextRound={helper.startNextRound}
            rows={rows}
          />
        );
      case 'checking':
      case 'saving-check':
        return <CheckPair audience={audience} notice={helper.notice} onAnswer={helper.answerCheck} step={step} />;
      case 'check-not-saved': {
        const { lower, upper } = step.check.pair;

        return (
          <div className="flex flex-col items-start gap-3 p-4 sm:px-6">
            <StepHeading key="check-not-saved">We couldn’t save your answer</StepHeading>
            <p className="text-sm text-muted">
              {`Your answer about ${upper.movie.title} and ${lower.movie.title} isn’t fully saved yet.`}
            </p>
            <Button variant="primary" onClick={helper.tryAgain}>Try again</Button>
          </div>
        );
      }
      case 'picking':
        return helper.choices.length > 0 ? (
          <PickMovies
            audience={audience}
            movies={helper.choices}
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
            onSkip={helper.skip}
            pickedCount={picked.length}
            step={step}
          />
        );
    }
  }

  return (
    <div className="border-t border-line">
      <div className="flex items-center justify-between gap-4 border-b border-line px-4 py-3 sm:px-6">
        <h3 className="font-semibold text-ink">{title}</h3>
        <Button onClick={close}>{closeLabel}</Button>
      </div>
      {isReadOnly ? null : <Progress {...rows} />}
      {content()}
    </div>
  );
}
