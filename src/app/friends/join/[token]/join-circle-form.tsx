'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent, type ReactNode } from 'react';

import type { CircleView } from '../../../../lib/friends';
import { Alert, Button, TextField } from '../../../ui';
import { circleHref } from '../../circle-href';
import { NAME_LIMITS, describeProblem, findNameProblem, sendFriends } from '../../friends-requests';

/** Asks for a name and joins. `children` say what friends will see, above the button. */
export function JoinCircleForm({ token, children }: { children: ReactNode; token: string }) {
  const router = useRouter();
  const [name, setName] = useState('');
  const [showsNameProblem, setShowsNameProblem] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [isJoining, setIsJoining] = useState(false);
  const nameProblem = findNameProblem(name, NAME_LIMITS.person);

  async function join(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setProblem(null);
    setShowsNameProblem(true);

    if (isJoining || nameProblem) return;

    setIsJoining(true);
    // Someone who was in it already, such as after a lost answer, gets the same answer.
    const answer = await sendFriends<{ circle: CircleView | null }>(
      'POST', '/circles/join', { memberName: name, token },
    );

    if (answer.ok) {
      // The button stays off while the circle opens.
      router.push(answer.data.circle ? circleHref(answer.data.circle.id) : '/friends');
      router.refresh();
      return;
    }

    setProblem(describeProblem(answer.problem, 'We couldn’t add you to this circle. Try again.'));
    setIsJoining(false);
    // Shows how to sign in and come back.
    if (answer.problem.status === 401) router.refresh();
  }

  return (
    <form noValidate className="flex flex-col gap-6" onSubmit={(event) => void join(event)}>
      <TextField
        label="Your name"
        name="member-name"
        autoComplete="off"
        value={name}
        onChange={(event) => setName(event.target.value)}
        hint="Type the name your friends know you by."
        error={showsNameProblem ? nameProblem : null}
      />
      {children}
      {problem ? <Alert tone="error">{problem}</Alert> : null}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button type="submit" variant="primary" disabled={isJoining}>
          {isJoining ? 'Joining…' : 'Join circle'}
        </Button>
        <p className="text-sm text-muted">You can leave at any time.</p>
      </div>
    </form>
  );
}
