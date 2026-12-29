'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

import type { CircleView, CountableList, MovieInCircles } from '../../lib/friends';
import type { PlanView } from '../../lib/friends/plan-types';
import { Alert, Button, Card, OpeningIndicator, PageHeader, TextField } from '../ui';
import { circleHref } from './circle-href';
import {
  answerListsQuestion, forgetFriends, keepOnlyPlaces, useAnsweredPlaces,
} from './friends-memory';
import { NAME_LIMITS, describeProblem, findNameProblem, sendFriends } from './friends-requests';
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

function StartCircle({ onStarted, onAlreadyInCircle }: {
  onAlreadyInCircle: (message: string) => Promise<void>;
  onStarted: (circle: CircleView) => void;
}) {
  const [name, setName] = useState('');
  const [memberName, setMemberName] = useState('');
  const [showsNameProblems, setShowsNameProblems] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [isStarting, setIsStarting] = useState(false);
  const nameProblem = findNameProblem(name, NAME_LIMITS.circle);
  const memberNameProblem = findNameProblem(memberName, NAME_LIMITS.person);

  async function start(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setProblem(null);
    setShowsNameProblems(true);

    if (isStarting || nameProblem || memberNameProblem) return;

    setIsStarting(true);
    const answer = await sendFriends<{ circle: CircleView | null }>('POST', '', { memberName, name });

    if (answer.ok && answer.data.circle) {
      onStarted(answer.data.circle);
      return;
    }

    const message = describeProblem(
      answer.ok ? { status: 0 } : answer.problem,
      'We couldn’t start your circle. Try again.',
    );

    if (!answer.ok && answer.problem.code === 'already_in_circle') await onAlreadyInCircle(message);
    setProblem(message);
    setIsStarting(false);
  }

  return (
    <Card as="section" title="Start a circle" description="Then invite your friends with one link.">
      <form noValidate className="flex flex-col gap-6" onSubmit={(event) => void start(event)}>
        <TextField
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
          <p className="text-sm text-muted">You can leave at any time.</p>
        </div>
      </form>
    </Card>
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
  const [shownNotice, setShownNotice] = useState(notice);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const isInCircle = circles.length > 0;

  useEffect(() => {
    // They left, were removed or never joined.
    if (circles.length === 0) forgetFriends(accountId);
    else keepOnlyPlaces(accountId, circles.map(ownIdIn));
  }, [accountId, circles]);

  function show(next: CircleView[]) {
    setCircles(next);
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
      {errorMessage ? <Alert tone="error">{errorMessage}</Alert> : null}
      {shownNotice ? <Alert>{shownNotice}</Alert> : null}
      {isInCircle ? (
        <>
          <CircleRows circles={circles} />
          <InCircles accountId={accountId} circles={circles} lists={lists} movies={movies} plans={plans} />
        </>
      ) : (
        <>
          <StartCircle
            onStarted={(circle) => show([circle])}
            onAlreadyInCircle={async (message) => {
              const answer = await sendFriends<{ circles: CircleView[] }>('GET', '/circles');

              if (answer.ok && answer.data.circles.length > 0) {
                setErrorMessage(message);
                show(answer.data.circles);
              }
            }}
          />
          <Card
            as="section"
            title="Join a friend’s circle"
            description="Ask your friend for their circle’s invite link, and open it to join."
          />
        </>
      )}
    </div>
  );
}
