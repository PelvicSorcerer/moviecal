'use client';

import { useEffect, useRef, useState } from 'react';

import type { PlanView } from '../../../lib/friends/plan-types';
import { formatReleaseDate } from '../../../lib/format-release-date';
import { moviePageHref } from '../../../lib/movie-page';
import {
  Alert, Button, ButtonLink, Card, EmptyState, MovieCard, PageHeader, TextLink,
} from '../../ui';
import { Disclosure, Question } from '../circle/disclosure';
import { ChooseTimes } from './choose-times';
import { GroupChatMessage, PickTime } from './pick-time';
import { PickedSeats } from './picked-seats';
import { PlanDays } from './plan-days';
import { useDraft } from './plan-draft';
import {
  answerWith, canAnswer, canDropOut, canJoin, canPick, describeAnswers, describeCancelling,
  describeGoing, describeNotified, findPicked, findYou, friendsIn, inWords, isMarked, listGoing,
  showDay, showHour, showPlace, writeAskedMessage, writePickedMessage, type PlanTime,
} from './plan-words';
import { markPlanSeen } from './seen-plans';
import { usePlan } from './use-plan';

type PlanChanges = ReturnType<typeof usePlan>;

/** The times and who marked them, until one is picked. */
function Answers({ plan, changes: { activity, answer } }: { changes: PlanChanges; plan: PlanView }) {
  const isAsked = canAnswer(plan);
  const saidNo = findYou(plan)?.answer === 'not_this_time';

  return (
    <Card
      as="section"
      title={isAsked ? 'Choose every time you’re in for' : 'Times'}
      description={isAsked
        ? `${saidNo ? 'You said not this time. Choose a time if you change your mind. ' : ''
        }It’s not a promise. You can change your mind later, even after a time is picked.`
        : undefined}
    >
      <PlanDays
        plan={plan}
        times={plan.times}
        control={isAsked ? (time) => (
          <input
            type="checkbox"
            className="mt-1 size-5 shrink-0 accent-accent"
            checked={isMarked(plan, time)}
            // A mark on a time that has started can still be taken off.
            disabled={activity === 'changing' || (time.isPast && !isMarked(plan, time))}
            onChange={() => void answer(answerWith(plan, time.id))}
          />
        ) : undefined}
      />
      {isAsked ? (
        <Button
          aria-pressed={saidNo}
          className="mt-4"
          disabled={activity === 'changing'}
          onClick={() => void answer({ notThisTime: !saidNo, timeIds: [] })}
        >
          {saidNo ? <span aria-hidden="true">✓</span> : null}Not this time
        </Button>
      ) : null}
    </Card>
  );
}

/** The picked time, and who is going. */
function Picked({ plan, time, changes: { activity, setGoing } }: {
  changes: PlanChanges;
  plan: PlanView;
  time: PlanTime;
}) {
  const isGoing = findYou(plan)?.going === true;
  const isComing = isGoing && !time.isPast;
  const ticketsUrl = time.bookingUrl ?? time.ticketsUrl;

  return (
    <>
      <Card as="section" title={describeGoing(plan)}>
        <p className="text-lg font-semibold text-ink">
          {showDay(time)}<br />{showHour(time)}{time.isPast ? ' · Started' : ''}
        </p>
        <p className="mt-1 text-sm text-muted [overflow-wrap:anywhere]">{showPlace(time)}</p>
        <PickedSeats time={time} />
        <div className="mt-4 flex flex-wrap gap-3 empty:hidden">
          {isComing && ticketsUrl ? (
            <ButtonLink
              href={ticketsUrl} variant="primary" prefetch={false} target="_blank" rel="noopener noreferrer"
            >
              Get tickets<span className="sr-only"> (opens in a new tab)</span>
            </ButtonLink>
          ) : null}
          {canDropOut(plan) || canJoin(plan) ? (
            <Button disabled={activity !== null} onClick={() => void setGoing(!isGoing)}>
              {isGoing ? 'I can’t make it' : 'I’m going'}
            </Button>
          ) : null}
        </div>
        {isComing ? (
          <p className="mt-4 text-sm text-muted">
            This time is in your <TextLink href="/settings/calendar">MovieCal calendar</TextLink>{' '}
            while you’re going. Calendar apps can take hours to show a new time.
          </p>
        ) : null}
      </Card>
      <Card as="section" flush title="Who’s going">
        <ul className="divide-y divide-line border-t border-line px-4 sm:px-6">
          {listGoing(plan).map(({ id, name, text }) => (
            <li key={id} className="flex min-h-11 items-center justify-between gap-4 py-2 text-sm">
              <span className="min-w-0 font-medium text-ink [overflow-wrap:anywhere]">{name}</span>
              <span className="shrink-0 text-muted">{text}</span>
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}

/** Offering more times, also after one is picked. */
function AddTimes({ plan, showtimesEnabled, changes: { activity, addTimes } }: {
  changes: PlanChanges;
  plan: PlanView;
  showtimesEnabled: boolean;
}) {
  const draft = useDraft(plan.times);
  const { chosen } = draft;
  const isBusy = activity !== null;

  return (
    <Card
      as="section"
      title="More times"
      description="Anyone in the plan can add times for everyone to choose from."
    >
      <Disclosure label="Add times" variant="secondary">
        {(close) => (
          <div className="mt-4 flex flex-col gap-4">
            <ChooseTimes
              chosenTitle="Times you’ll add"
              draft={draft}
              isBusy={isBusy}
              movie={plan.movie}
              showtimesEnabled={showtimesEnabled}
            />
            <div className="flex flex-wrap gap-3">
              <Button
                variant="primary"
                disabled={isBusy || chosen.length === 0}
                onClick={() => {
                  if (draft.dropStarted()) {
                    void addTimes(chosen).then((isDone) => { if (isDone) close(); });
                  }
                }}
              >
                {isBusy ? 'Saving…' : chosen.length === 0
                  ? 'Choose a time' : `Add ${chosen.length} ${chosen.length === 1 ? 'time' : 'times'}`}
              </Button>
              <Button variant="quiet" disabled={isBusy} onClick={close}>Not now</Button>
            </div>
          </div>
        )}
      </Disclosure>
    </Card>
  );
}

/** One movie plan: answering it, or who is going, and running it for whoever may. */
export function PlanPageClient({
  accountId, initialPlan, namesCircle = false, showtimesEnabled = false, wasJustStarted = false,
}: {
  accountId: string;
  /** Null for a plan that isn't there, or isn't the visitor's to see. */
  initialPlan: PlanView | null;
  /** Whether to say which circle it is with, for someone in several. */
  namesCircle?: boolean;
  showtimesEnabled?: boolean;
  /** Whether the visitor comes from starting it. */
  wasJustStarted?: boolean;
}) {
  const changes = usePlan(initialPlan);
  const { activity, cancel, pick, plan, problem } = changes;
  const [isCancelled, setIsCancelled] = useState(false);
  /** Who hears about the time that was just picked here. */
  const [picked, setPicked] = useState<{ notified: string; timeId: string } | null>(null);
  const problemRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (plan) markPlanSeen(accountId, plan);
  }, [accountId, plan]);

  // What was pressed can be far below the message.
  useEffect(() => {
    if (problem) problemRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [problem]);

  const header = <PageHeader title="Movie plan" back={{ href: '/friends', label: 'Friends' }} />;

  if (!plan) {
    return (
      <div className="flex max-w-2xl flex-col gap-6">
        {header}
        <div role="status">
          <EmptyState
            title={isCancelled ? 'The plan was cancelled' : 'This plan isn’t available'}
            description={isCancelled ? undefined : 'It may be over, or it was cancelled.'}
          />
        </div>
      </div>
    );
  }

  const time = findPicked(plan);
  const isBusy = activity !== null;
  const isYours = findYou(plan)?.id === plan.startedBy;

  async function pickTime(current: PlanView, timeId: string, close: () => void) {
    const notified = describeNotified(current);

    if (await pick(timeId)) {
      close();
      setPicked({ notified, timeId });
    }
  }

  return (
    <div className="flex max-w-2xl flex-col gap-6">
      {header}
      {problem ? <div ref={problemRef}><Alert tone="error">{problem}</Alert></div> : null}
      {time && picked?.timeId === time.id ? (
        <Alert tone="success" title="The time is set">
          {picked.notified}
          <GroupChatMessage message={writePickedMessage(plan, time)} />
        </Alert>
      ) : null}
      {wasJustStarted && isYours && !time && !plan.isOver ? (
        <Alert tone="success" title={`You asked ${inWords(friendsIn(plan).map(({ name }) => name))}`}>
          {describeNotified(plan)}
          <GroupChatMessage message={writeAskedMessage(plan)} />
        </Alert>
      ) : null}
      {plan.isOver ? <Alert role={undefined}>This plan is over.</Alert> : null}

      <MovieCard
        title={plan.movie.title}
        posterPath={plan.movie.posterPath}
        href={moviePageHref(plan.movie.tmdbId)}
        releaseDate={formatReleaseDate(plan.movie.releaseDate)}
        headingLevel={2}
        details={namesCircle ? (
          <p>With <strong className="font-semibold text-ink">{plan.circle.name}</strong></p>
        ) : undefined}
      >
        {time ? null : describeAnswers(plan).map((sentence) => <p key={sentence}>{sentence}</p>)}
      </MovieCard>

      {time ? <Picked plan={plan} time={time} changes={changes} /> : <Answers plan={plan} changes={changes} />}

      {plan.isOver ? null : (
        <AddTimes plan={plan} changes={changes} showtimesEnabled={showtimesEnabled} />
      )}

      {plan.canManage ? (
        <Card as="section" title="You run this plan">
          <div className="flex flex-wrap gap-3">
            {canPick(plan) ? (
              <Disclosure
                key={plan.pickedTimeId}
                label={time ? 'Change the time' : 'Pick the time'}
                variant={time ? 'secondary' : 'primary'}
              >
                {(close) => (
                  <PickTime
                    plan={plan}
                    isBusy={isBusy}
                    onCancel={close}
                    onPick={(timeId) => void pickTime(plan, timeId, close)}
                  />
                )}
              </Disclosure>
            ) : null}
            <Disclosure label="Cancel the plan">
              {(close) => (
                <Question
                  title="Cancel this plan?"
                  message={describeCancelling(plan)}
                  cancelLabel="Keep plan"
                  confirmLabel="Yes, cancel it"
                  busyLabel="Cancelling…"
                  isBusy={isBusy}
                  onCancel={close}
                  onConfirm={() => void cancel().then((isDone) => {
                    if (isDone) setIsCancelled(true); else close();
                  })}
                />
              )}
            </Disclosure>
          </div>
        </Card>
      ) : null}

      {plan.credits.map(({ name, url }) => (
        <p key={name} className="text-sm text-muted">
          Some showtimes by{' '}
          <TextLink href={url} prefetch={false} target="_blank" rel="noopener noreferrer">
            {name}<span className="sr-only"> (opens in a new tab)</span>
          </TextLink>
        </p>
      ))}
    </div>
  );
}
