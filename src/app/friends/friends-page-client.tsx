'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import type { CircleAndInvite, CircleView } from '../../lib/friends';
import type { PlanView } from '../../lib/friends/plan-types';
import { Alert, Button, Card, OpeningIndicator, PageHeader, TextField } from '../ui';
import { NAME_LIMITS, describeProblem, findNameProblem, sendFriends } from './friends-requests';
import { PlansSection } from './plans/plans-section';
import { WhatFriendsSee } from './what-friends-see';

function CircleRow({ circle }: { circle: CircleView }) {
  const count = circle.members.length;

  return (
    <Card as="section" flush title="Your circle">
      <div className="relative flex min-h-14 items-center justify-between gap-3 rounded-b-xl border-t border-line px-4 py-3 hover:bg-subtle sm:px-6">
        <div className="min-w-0 [overflow-wrap:anywhere]">
          <Link href="/friends/circle" className="font-medium text-ink after:absolute after:inset-0">
            {circle.name}
            <OpeningIndicator label="Opening circle…" />
          </Link>
          <p className="mt-1 text-sm text-muted">{count === 1 ? 'Only you' : `${count} people`}</p>
        </div>
        <span aria-hidden="true" className="text-lg leading-none text-muted">›</span>
      </div>
    </Card>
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

/** Start a circle, or open the one the person is in. */
export function FriendsPageClient({ accountId, initialCircle, notice, plans }: {
  accountId: string;
  initialCircle: CircleView | null;
  /** Shown to someone in no circle. */
  notice: string | null;
  /** Null when they couldn't be read. */
  plans: PlanView[] | null;
}) {
  const router = useRouter();
  const [circle, setCircle] = useState(initialCircle);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  function show(next: CircleView) {
    setCircle(next);
    // Otherwise Back and Forward show the pages as they were before.
    router.refresh();
  }

  return (
    <div className="flex max-w-2xl flex-col gap-6">
      <PageHeader
        title="Friends"
        description="A circle shows you and your friends which movies you all want to see. Find those movies on the Friends tab of the MovieCal iPhone app."
      />
      {errorMessage ? <Alert tone="error">{errorMessage}</Alert> : null}
      {circle ? (
        <>
          <CircleRow circle={circle} />
          <PlansSection accountId={accountId} plans={plans} />
        </>
      ) : (
        <>
          {notice ? <Alert>{notice}</Alert> : null}
          <StartCircle
            onStarted={show}
            onAlreadyInCircle={async (message) => {
              const answer = await sendFriends<CircleAndInvite>('GET');

              if (answer.ok && answer.data.circle) {
                setErrorMessage(message);
                show(answer.data.circle);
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
