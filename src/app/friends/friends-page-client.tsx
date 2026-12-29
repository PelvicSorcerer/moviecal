'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

import type { CircleView, CountableList, MovieInCircles } from '../../lib/friends';
import type { PlanView } from '../../lib/friends/plan-types';
import { Alert, Button, Card, OpeningIndicator, PageHeader, TextField } from '../ui';
import { Disclosure } from './circle/disclosure';
import { circleHref } from './circle-href';
import {
  answerListsQuestion, forgetFriends, keepOnlyPlaces, useAnsweredPlaces,
} from './friends-memory';
import {
  MOST_CIRCLES, NAME_LIMITS, TOO_MANY_CIRCLES, describeProblem, findNameProblem, mayHaveWorked,
  sendFriends, tidyName, type FriendsProblem,
} from './friends-requests';
import { ListsQuestion, MoviesInCommon } from './movies-in-common';
import { PlansSection } from './plans/plans-section';
import { WhatFriendsSee } from './what-friends-see';

/** A way into each of the person's circles, the one they joined first at the top. */
function CircleRows({ circles }: { circles: CircleView[] }) {
  return (
    <Card as="section" flush title={circles.length === 1 ? 'Your circle' : 'Your circles'}>
      <ul>
        {circles.map(({ id, members, name }) => (
          <li
            key={id}
            className="relative flex min-h-14 items-center justify-between gap-3 border-t border-line px-4 py-3 last:rounded-b-xl hover:bg-subtle sm:px-6"
          >
            <div className="min-w-0 [overflow-wrap:anywhere]">
              <Link href={circleHref(id)} className="font-medium text-ink after:absolute after:inset-0">
                {name}
                <OpeningIndicator label="Opening circle…" />
              </Link>
              <p className="mt-1 text-sm text-muted">
                {members.length === 1 ? 'Only you' : `${members.length} people`}
              </p>
            </div>
            <span aria-hidden="true" className="text-lg leading-none text-muted">›</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** The person's own id in one of their circles. */
const ownIdIn = ({ members }: CircleView) => members.find(({ isYou }) => isYou)?.id ?? '';

/** For someone in a circle: the plans and the movies in common of all their circles. */
function InCircles({ accountId, circles, lists, movies, plans }: FriendsInCommon & {
  circles: CircleView[];
}) {
  const answered = useAnsweredPlaces(accountId);
  const isInSeveral = circles.length > 1;
  const asksAbout = (circle: CircleView) => {
    const own = lists[circle.id];

    return answered !== null && !answered.includes(ownIdIn(circle))
      && own != null && own.length > 0 && !own.some(({ counts }) => counts);
  };
  // One question at a time.
  const asked = circles.find(asksAbout);

  useEffect(() => {
    // Chosen before, perhaps in the app.
    circles.filter(({ id }) => lists[id]?.some(({ counts }) => counts))
      .forEach((circle) => answerListsQuestion({ accountId, memberId: ownIdIn(circle) }));
  }, [accountId, circles, lists]);

  return (
    <>
      {asked ? (
        <ListsQuestion
          key={asked.id}
          circle={asked}
          namesCircle={isInSeveral}
          onDismiss={() => answerListsQuestion({ accountId, memberId: ownIdIn(asked) })}
        />
      ) : null}
      <PlansSection accountId={accountId} namesCircles={isInSeveral} plans={plans} />
      <MoviesInCommon
        accountId={accountId}
        circles={circles}
        movies={movies}
        // The question leads there too.
        offersListsIn={circles.filter((circle) => (
          answered !== null && !asksAbout(circle) && lists[circle.id]?.some(({ counts }) => !counts)
        ))}
      />
    </>
  );
}

/**
 * The circle that was started all the same when only the answer was lost: one that wasn't
 * there `before`. Null when there is none, and undefined when that can't be checked.
 */
async function findStarted(name: string, before: string[]): Promise<CircleView | null | undefined> {
  const answer = await sendFriends<{ circles: CircleView[] }>('GET', '/circles');

  return answer.ok ? answer.data.circles.find((circle) => (
    !before.includes(circle.id) && circle.name === tidyName(name)
    && circle.isInCharge && circle.members.length === 1
  )) ?? null : undefined;
}

function StartCircle({ circles, onCancel, onStarted }: {
  /** The ones the person is in. */
  circles: CircleView[];
  /** Missing for someone in no circle, who always sees the form. */
  onCancel?: () => void;
  onStarted: (circle: CircleView) => void;
}) {
  const router = useRouter();
  /** The circles there were before a start whose answer was lost. */
  const beforeLostStart = useRef<string[] | null>(null);
  const [name, setName] = useState('');
  const [memberName, setMemberName] = useState('');
  const [showsNameProblems, setShowsNameProblems] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [isStarting, setIsStarting] = useState(false);
  const nameProblem = findNameProblem(name, NAME_LIMITS.circle);
  const memberNameProblem = findNameProblem(memberName, NAME_LIMITS.person);

  /** Null once the circle is there. Trying again never starts a second one. */
  async function tryToStart(): Promise<FriendsProblem | null> {
    const before = beforeLostStart.current ?? circles.map(({ id }) => id);

    if (beforeLostStart.current) {
      const earlier = await findStarted(name, before);

      // Without knowing, the first one may be there.
      if (earlier === undefined) return { status: 0 };
      if (earlier) {
        onStarted(earlier);
        return null;
      }
    }

    const answer = await sendFriends<{ circle: CircleView | null }>(
      'POST', '/circles', { memberName, name },
    );

    if (answer.ok && answer.data.circle) {
      onStarted(answer.data.circle);
      return null;
    }

    const refusal = answer.ok ? { status: 0 } : answer.problem;

    if (mayHaveWorked(refusal)) {
      beforeLostStart.current = before;
      const started = await findStarted(name, before);

      if (started) {
        onStarted(started);
        return null;
      }
    }

    return refusal;
  }

  async function start(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setProblem(null);
    setShowsNameProblems(true);

    if (isStarting || nameProblem || memberNameProblem) return;

    setIsStarting(true);
    const refusal = await tryToStart();
    if (refusal === null) return;

    setProblem(describeProblem(refusal, 'We couldn’t start your circle. Try again.'));
    setIsStarting(false);
    // The others were joined somewhere else.
    if (refusal.code === 'too_many_circles') router.refresh();
  }

  return (
    <Card as="section" title="Start a circle" description="Then invite your friends with one link.">
      <form noValidate className="flex flex-col gap-6" onSubmit={(event) => void start(event)}>
        <TextField
          autoFocus={onCancel !== undefined}
          label="Circle’s name"
          name="circle-name"
          autoComplete="off"
          value={name}
          onChange={(event) => setName(event.target.value)}
          hint="Such as “Friday Crew”."
          error={showsNameProblems ? nameProblem : null}
        />
        <TextField
          label="Your name"
          name="member-name"
          autoComplete="off"
          value={memberName}
          onChange={(event) => setMemberName(event.target.value)}
          hint="The friends you invite see both names."
          error={showsNameProblems ? memberNameProblem : null}
        />
        <WhatFriendsSee />
        {problem ? <Alert tone="error">{problem}</Alert> : null}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Button type="submit" variant="primary" disabled={isStarting}>
            {isStarting ? 'Starting…' : 'Start circle'}
          </Button>
          {onCancel ? <Button variant="quiet" disabled={isStarting} onClick={onCancel}>Cancel</Button> : null}
          <p className="text-sm text-muted">You can leave at any time.</p>
        </div>
      </form>
    </Card>
  );
}

function JoinCircle() {
  return (
    <Card
      as="section"
      title="Join a friend’s circle"
      description="Ask your friend for their circle’s invite link, and open it to join."
    />
  );
}

/** For someone in a circle already. */
function StartOrJoinAnother({ circles, onStarted }: {
  circles: CircleView[];
  onStarted: (circle: CircleView) => void;
}) {
  const [startedName, setStartedName] = useState<string | null>(null);

  return (
    <div className="flex flex-col gap-4">
      <div aria-live="polite" className="empty:-mb-4">
        {startedName ? <Alert tone="success" role={undefined}>You started {startedName}.</Alert> : null}
      </div>
      {circles.length < MOST_CIRCLES ? (
        <div className="flex flex-wrap gap-4">
          <Disclosure label="Start or join another circle" variant="secondary">
            {(close) => (
              <div className="flex flex-col gap-4">
                <JoinCircle />
                <StartCircle
                  circles={circles}
                  onCancel={close}
                  onStarted={(circle) => {
                    setStartedName(circle.name);
                    close();
                    onStarted(circle);
                  }}
                />
              </div>
            )}
          </Disclosure>
        </div>
      ) : <p className="text-sm text-muted">{TOO_MANY_CIRCLES}</p>}
    </div>
  );
}

interface FriendsInCommon {
  accountId: string;
  /** The shared lists that can count in each circle, by its id. Null or missing when that isn't known. */
  lists: Record<string, CountableList[] | null | undefined>;
  /** Null when they couldn't be loaded, and undefined before the person was in a circle. */
  movies: MovieInCircles[] | null | undefined;
  /** Null when they couldn't be read. */
  plans: PlanView[] | null;
}

/** Start a circle, or see the person's circles, their plans and the movies in common. */
export function FriendsPageClient({
  accountId, initialCircles, lists, movies, notice, plans,
}: FriendsInCommon & {
  /** The one they joined first at the top. */
  initialCircles: CircleView[];
  /** Why they were brought here from a circle's page. */
  notice: string | null;
}) {
  const router = useRouter();
  const [circles, setCircles] = useState(initialCircles);
  const [latestCircles, setLatestCircles] = useState(initialCircles);
  const [shownNotice, setShownNotice] = useState(notice);
  const isInCircle = circles.length > 0;

  // The page was loaded again, with the movies and lists that go with these circles.
  if (latestCircles !== initialCircles) {
    setLatestCircles(initialCircles);
    setCircles(initialCircles);
  }

  useEffect(() => {
    // They left, were removed or never joined.
    if (circles.length === 0) forgetFriends(accountId);
    else keepOnlyPlaces(accountId, circles.map(ownIdIn));
  }, [accountId, circles]);

  function showStarted(circle: CircleView) {
    setCircles([...circles, circle]);
    // It was about a circle from before.
    setShownNotice(null);
    if (notice) router.replace('/friends');
    // Otherwise Back and Forward show the pages as they were before.
    router.refresh();
  }

  return (
    <div className="flex max-w-2xl flex-col gap-6">
      <PageHeader
        title="Friends"
        description="A circle shows you and your friends which movies you all want to see."
      />
      {shownNotice ? <Alert>{shownNotice}</Alert> : null}
      {isInCircle ? (
        <>
          <CircleRows circles={circles} />
          <StartOrJoinAnother circles={circles} onStarted={showStarted} />
          <InCircles accountId={accountId} circles={circles} lists={lists} movies={movies} plans={plans} />
        </>
      ) : (
        <>
          <StartCircle circles={circles} onStarted={showStarted} />
          <JoinCircle />
        </>
      )}
    </div>
  );
}
