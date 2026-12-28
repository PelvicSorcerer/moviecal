'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';

import type { PlanView } from '../../../lib/friends/plan-types';
import { sendFriends, type FriendsAnswer, type FriendsProblem } from '../friends-requests';
import { TOO_MANY_TIMES, isOffered, readTimeZone, type DraftTime } from './plan-draft';
import { hasAnswer, withAnswer, withGoing, type PlanAnswerInput } from './plan-words';

type PlanReply = { plan: PlanView } | null;

const isGone = ({ code }: FriendsProblem) => code === 'plan_not_found';

/** Why a change didn't work, in the app's words (MoviePlans.swift). */
function explain({ code, status }: FriendsProblem): string {
  if (status === 401) return 'Your session expired. Sign in again to continue.';

  switch (code) {
    case 'time_picked':
      return 'A time was picked in the meantime. Here it is.';
    case 'picked_time_changed':
      return 'The time was changed in the meantime. This is the new one.';
    case 'time_past':
      return 'That time has already started.';
    case 'plan_over':
      return 'This plan is over, so it can’t be changed.';
    case 'too_many_times':
      return TOO_MANY_TIMES;
    case 'access_denied':
      return 'You can’t change this plan anymore.';
    default:
      return 'We couldn’t save that. Try again.';
  }
}

/** One plan and the changes to it. The plan is null once it is gone. */
export function usePlan(initialPlan: PlanView | null) {
  const router = useRouter();
  const [plan, setPlan] = useState(initialPlan);
  const [problem, setProblem] = useState<string | null>(null);
  /** While answering, more presses can follow, and are sent next. */
  const [activity, setActivity] = useState<'answering' | 'changing' | null>(null);
  const activityRef = useRef<typeof activity>(null);
  const nextAnswerRef = useRef<PlanAnswerInput | null>(null);

  function begin(next: typeof activity) {
    activityRef.current = next;
    setActivity(next);
  }

  /** Sends a change, and shows the plan as it is after it. Returns that plan if it worked. */
  async function change(
    known: PlanView,
    kind: 'answering' | 'changing',
    send: (path: string) => Promise<FriendsAnswer<PlanReply>>,
    isDone: (now: PlanView | null) => boolean,
  ): Promise<{ plan: PlanView | null } | null> {
    const path = `/plans/${known.id}`;
    begin(kind);
    setProblem(null);
    const answer = await send(path);
    let now = answer.ok ? answer.data?.plan ?? null : known;
    let isCurrent = answer.ok;

    if (!answer.ok && answer.problem.status !== 401) {
      // It may have worked with only the answer lost, or the plan changed meanwhile.
      begin('changing');
      const look = isGone(answer.problem) ? answer : await sendFriends<PlanReply>('GET', path);
      isCurrent = look.ok || isGone(look.problem);
      now = look.ok ? look.data?.plan ?? null : isCurrent ? null : known;
    }

    const hasWorked = answer.ok || (isCurrent && isDone(now));
    setPlan(now);
    if (!answer.ok && !hasWorked && now) setProblem(explain(answer.problem));
    begin(null);
    // Otherwise Back and Forward show the pages as they were before.
    if (isCurrent) router.refresh();

    return hasWorked ? { plan: now } : null;
  }

  /** Shows the answer at once. Each is whole, so only the last one pressed has to arrive. */
  async function answer(input: PlanAnswerInput) {
    if (!plan || activityRef.current === 'changing') return;

    setProblem(null);
    setPlan(withAnswer(plan, input));
    nextAnswerRef.current = input;

    if (activityRef.current) return;

    let sent = input;
    await change(plan, 'answering', async (path) => {
      for (;;) {
        sent = nextAnswerRef.current ?? sent;
        nextAnswerRef.current = null;
        const reply = await sendFriends<PlanReply>('PUT', `${path}/answer`, sent);

        if (!nextAnswerRef.current) return reply;
      }
    }, (now) => now !== null && hasAnswer(now, sent));
  }

  /** Joins the picked time or drops out of it. Shown at once. */
  async function setGoing(going: boolean) {
    if (!plan || activityRef.current) return;

    const timeId = plan.pickedTimeId;
    setPlan(withGoing(plan, going));
    await change(
      plan,
      'changing',
      (path) => sendFriends('PUT', `${path}/going`, { going, timeId }),
      (now) => now?.pickedTimeId === timeId
        && now.people.some((person) => person.isYou && person.going === going),
    );
  }

  /** Returns whether the time is picked now. */
  async function pick(timeId: string): Promise<boolean> {
    if (!plan || activityRef.current) return false;

    return await change(
      plan,
      'changing',
      (path) => sendFriends('PUT', `${path}/pick`, { timeId }),
      (now) => now?.pickedTimeId === timeId,
    ) !== null;
  }

  /** Returns whether the plan has these times now. */
  async function addTimes(times: DraftTime[]): Promise<boolean> {
    if (!plan || activityRef.current) return false;

    return await change(
      plan,
      'changing',
      (path) => sendFriends('POST', `${path}/times`, { timeZone: readTimeZone(), times }),
      (now) => now !== null && times.every((time) => isOffered(now.times, time)),
    ) !== null;
  }

  /** Returns whether the plan is cancelled now. */
  async function cancel(): Promise<boolean> {
    if (!plan || activityRef.current) return false;

    return await change(
      plan, 'changing', (path) => sendFriends('DELETE', path), (now) => now === null,
    ) !== null;
  }

  return { activity, addTimes, answer, cancel, pick, plan, problem, setGoing };
}
