'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';

import { TOO_MANY_LOOKUPS } from '../../../lib/api/rate-limit';
import type { CircleAndInvite } from '../../../lib/friends';
import type { PlanView } from '../../../lib/friends/plan-types';
import { Button, ButtonLink, Card } from '../../ui';
import { sendFriends, type FriendsAnswer, type FriendsProblem } from '../friends-requests';
import { ChooseTimes } from './choose-times';
import {
  TIME_STARTED, isOffered, readTimeZone, useDraft, type DraftTime, type PlannableMovie,
} from './plan-draft';

interface Friend {
  id: string;
  name: string;
}

const planHref = (id: string, notice = '') => `/friends/plans/${id}${notice}`;

/**
 * Starts the plan. When that seems to fail, it looks for the plan, because an
 * earlier try may have made it with only the answer lost.
 */
async function start(plan: {
  id: string;
  memberIds: string[];
  times: DraftTime[];
  tmdbId: number;
}): Promise<FriendsAnswer<{ plan: PlanView }>> {
  for (let isRetry = false; ; isRetry = true) {
    const answer = await sendFriends<{ plan: PlanView }>(
      'POST', '/plans', { ...plan, timeZone: readTimeZone() },
    );

    if (answer.ok || answer.problem.status === 401) return answer;

    const made = await sendFriends<{ plan: PlanView }>('GET', `/plans/${plan.id}`);

    if (!made.ok) return answer;
    // Once more only when the plan is there without some of the times.
    if (isRetry || plan.times.every((time) => isOffered(made.data.plan.times, time))) return made;
  }
}

/** Why asking didn't work, in the app's words (PlanDraft.swift). */
function explain({ code, status }: FriendsProblem): string {
  if (status === 401) return 'Your session expired. Sign in again to continue.';

  switch (code) {
    case 'time_past':
      return TIME_STARTED;
    case 'member_not_found':
      return 'Someone you’re asking is no longer in your circle. Check who you’re asking and try again.';
    case 'access_denied':
      return 'You’re no longer in a circle, so there’s nobody to ask.';
    case 'rate_limited':
      return `We couldn’t ask your friends. Your choices are still here. ${TOO_MANY_LOOKUPS}`;
    default:
      return 'We couldn’t ask your friends. Your choices are still here, so try again.';
  }
}

/** On a movie's page: the friends who want to see it too, and planning a time with them. */
export function FriendsAndPlan({ friends, movie, people: firstPeople, planId, showtimesEnabled }: {
  friends: Friend[];
  movie: PlannableMovie;
  /** Everyone else in the circle. */
  people: Friend[];
  /** The plan to see this movie that is already running. */
  planId: string | null;
  showtimesEnabled: boolean;
}) {
  const router = useRouter();
  const draft = useDraft([]);
  // Kept while the page is open, so that asking again never makes a second plan.
  const [id] = useState(() => crypto.randomUUID());
  const [people, setPeople] = useState(firstPeople);
  const [asked, setAsked] = useState(() => friends.map((friend) => friend.id));
  const [isOpen, setIsOpen] = useState(false);
  const [activity, setActivity] = useState<'asking' | 'opening' | null>(null);
  const isAskingRef = useRef(false);
  const { chosen, setProblem } = draft;
  const askedPeople = people.filter((person) => asked.includes(person.id));
  const isWanting = (person: Friend) => friends.some((friend) => friend.id === person.id);

  async function toggle() {
    if (isOpen) {
      setIsOpen(false);
      return;
    }

    // A friend may have just started one.
    setActivity('opening');
    const answer = await sendFriends<{ plans: PlanView[] }>('GET', '/plans');
    const running = answer.ok
      ? answer.data.plans.find((plan) => plan.movie.tmdbId === movie.tmdbId) : undefined;

    if (running) {
      router.push(planHref(running.id));
    } else {
      setActivity(null);
      setIsOpen(true);
    }
  }

  async function ask() {
    if (isAskingRef.current || !draft.dropStarted()) return;

    isAskingRef.current = true;
    setActivity('asking');
    const answer = await start({
      id, memberIds: askedPeople.map((person) => person.id), times: chosen, tmdbId: movie.tmdbId,
    });

    if (answer.ok) {
      router.push(planHref(id, '?notice=asked'));
      return;
    }

    if (answer.problem.code === 'member_not_found') {
      const now = await sendFriends<CircleAndInvite>('GET');
      if (now.ok && now.data.circle) setPeople(now.data.circle.members.filter(({ isYou }) => !isYou));
    }

    setProblem(explain(answer.problem));
    isAskingRef.current = false;
    setActivity(null);
  }

  return (
    <>
      <section className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-xl border border-accent/30 bg-accent-soft p-4 [overflow-wrap:anywhere] sm:px-6">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-ink">Friends who want to see it</h2>
          <p className="mt-1 text-sm text-ink">{friends.map(({ name }) => name).join(', ')}</p>
        </div>
        {planId ? <ButtonLink href={planHref(planId)}>See the plan</ButtonLink> : (
          <Button aria-expanded={isOpen} disabled={activity !== null} onClick={() => void toggle()}>
            {activity === 'opening' ? 'Opening…' : isOpen ? 'Close' : 'Plan a time'}
          </Button>
        )}
      </section>

      {isOpen ? (
        <Card as="section" title="Plan a time" description="Choose the times worth asking about.">
          <ChooseTimes
            chosenTitle="Times you’ll ask about"
            draft={draft}
            isBusy={activity !== null}
            movie={movie}
            showtimesEnabled={showtimesEnabled}
          />
          <fieldset className="mt-4 border-t border-line pt-4 text-sm" disabled={activity !== null}>
            <legend className="float-left w-full font-semibold text-ink">Who to ask</legend>
            <div className="clear-left flex flex-col pt-1">
              {[...people].sort((left, right) => Number(isWanting(right)) - Number(isWanting(left)))
                .map((person) => (
                  <label
                    key={person.id}
                    className="-mx-2 flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2 py-2 hover:bg-subtle"
                  >
                    <input
                      type="checkbox"
                      className="size-5 shrink-0 accent-accent"
                      checked={asked.includes(person.id)}
                      onChange={(event) => {
                        setProblem(null);
                        setAsked(event.target.checked
                          ? [...asked, person.id] : asked.filter((each) => each !== person.id));
                      }}
                    />
                    <span className="min-w-0 font-medium text-ink [overflow-wrap:anywhere]">{person.name}</span>
                    {isWanting(person) ? <span className="text-muted">Wants to see it</span> : null}
                  </label>
                ))}
            </div>
            <p className="mt-1 text-muted">
              Nobody is signed up by being asked. Each friend answers for themselves.
            </p>
          </fieldset>
          <Button
            variant="primary"
            className="mt-4"
            disabled={activity !== null || chosen.length === 0 || askedPeople.length === 0}
            onClick={() => void ask()}
          >
            {activity === 'asking' ? 'Sending…'
              : chosen.length === 0 ? 'Choose a time'
                : askedPeople.length === 0 ? 'Choose who to ask'
                  : `Ask about ${chosen.length} ${chosen.length === 1 ? 'time' : 'times'}`}
          </Button>
        </Card>
      ) : null}
    </>
  );
}
