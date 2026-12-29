'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';

import type { CircleForMovie } from '../../../lib/api/friends-web';
import { TOO_MANY_LOOKUPS } from '../../../lib/api/rate-limit';
import type { CircleAndInvite } from '../../../lib/friends';
import type { PlanView } from '../../../lib/friends/plan-types';
import { Button, ButtonLink, Card } from '../../ui';
import { sendFriends, type FriendsAnswer, type FriendsProblem } from '../friends-requests';
import { ChooseTimes } from './choose-times';
import {
  TIME_STARTED, isOffered, readTimeZone, useDraft, type DraftTime, type PlannableMovie,
} from './plan-draft';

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

/** Why asking didn't work, in the app's words (PlanDraft.swift). `where` is the circle. */
function explain({ code, status }: FriendsProblem, where: string): string {
  if (status === 401) return 'Your session expired. Sign in again to continue.';

  switch (code) {
    case 'time_past':
      return TIME_STARTED;
    case 'member_not_found':
      return `Someone you’re asking is no longer in ${where}. Check who you’re asking and try again.`;
    case 'access_denied':
      return 'You’re no longer in a circle, so there’s nobody to ask.';
    case 'rate_limited':
      return `We couldn’t ask your friends. Your choices are still here. ${TOO_MANY_LOOKUPS}`;
    default:
      return 'We couldn’t ask your friends. Your choices are still here, so try again.';
  }
}

/**
 * Planning a time with the people of one circle. It is there while closed too, so
 * that a circle's choices are kept and never reach another one.
 */
function PlanForm({ circle, isAsking, isOpen, movie, namesCircle, onAsking, showtimesEnabled }: {
  circle: CircleForMovie;
  isAsking: boolean;
  isOpen: boolean;
  movie: PlannableMovie;
  namesCircle: boolean;
  onAsking: (isAsking: boolean) => void;
  showtimesEnabled: boolean;
}) {
  const router = useRouter();
  const draft = useDraft([]);
  // Kept while the page is open, so that asking again never makes a second plan.
  const [id] = useState(() => crypto.randomUUID());
  const [people, setPeople] = useState(circle.people);
  const [asked, setAsked] = useState(() => circle.friends.map((friend) => friend.id));
  const isAskingRef = useRef(false);
  const { chosen, setProblem } = draft;
  const askedPeople = people.filter((person) => asked.includes(person.id));
  const isWanting = (person: { id: string }) => circle.friends.some((friend) => friend.id === person.id);

  async function ask() {
    if (isAskingRef.current || !draft.dropStarted()) return;

    isAskingRef.current = true;
    onAsking(true);
    const answer = await start({
      id, memberIds: askedPeople.map((person) => person.id), times: chosen, tmdbId: movie.tmdbId,
    });

    if (answer.ok) {
      router.push(planHref(id, '?notice=asked'));
      return;
    }

    const where = namesCircle ? circle.name : 'your circle';
    let problem = explain(answer.problem, where);

    if (answer.problem.code === 'member_not_found') {
      const now = await sendFriends<CircleAndInvite>('GET', `/circles/${encodeURIComponent(circle.id)}`);

      if (now.ok) setPeople(now.data.circle?.members.filter(({ isYou }) => !isYou) ?? []);
      if (now.ok && !now.data.circle) problem = `You’re no longer in ${where}, so there’s nobody to ask.`;
    }

    setProblem(problem);
    isAskingRef.current = false;
    onAsking(false);
  }

  if (!isOpen) return null;

  return (
    <Card
      as="section"
      className="[overflow-wrap:anywhere]"
      title={namesCircle ? `Plan a time with ${circle.name}` : 'Plan a time'}
      description="Choose the times worth asking about."
    >
      <ChooseTimes
        chosenTitle="Times you’ll ask about"
        draft={draft}
        isBusy={isAsking}
        movie={movie}
        showtimesEnabled={showtimesEnabled}
      />
      <fieldset className="mt-4 border-t border-line pt-4 text-sm" disabled={isAsking}>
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
        disabled={isAsking || chosen.length === 0 || askedPeople.length === 0}
        onClick={() => void ask()}
      >
        {isAsking ? 'Sending…'
          : chosen.length === 0 ? 'Choose a time'
            : askedPeople.length === 0 ? 'Choose who to ask'
              : `Ask about ${chosen.length} ${chosen.length === 1 ? 'time' : 'times'}`}
      </Button>
    </Card>
  );
}

/**
 * On a movie's page: the friends who want to see it too, and planning a time with
 * them. For someone in several circles, a row for each circle that has any.
 */
export function FriendsAndPlan({ circles, isInSeveral, movie, showtimesEnabled }: {
  /** Never empty. */
  circles: CircleForMovie[];
  isInSeveral: boolean;
  movie: PlannableMovie;
  showtimesEnabled: boolean;
}) {
  const router = useRouter();
  /** The circle whose form is open. Only ever one. */
  const [openId, setOpenId] = useState<string | null>(null);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [isAsking, setIsAsking] = useState(false);

  async function toggle(circleId: string) {
    setOpenId(null);
    if (openId === circleId) return;

    // A friend in this circle may have just started one.
    setOpeningId(circleId);
    const answer = await sendFriends<{ plans: PlanView[] }>('GET', '/plans');
    const running = answer.ok ? answer.data.plans.find((plan) => (
      plan.circle.id === circleId && plan.movie.tmdbId === movie.tmdbId
    )) : undefined;

    if (running) {
      router.push(planHref(running.id));
    } else {
      setOpeningId(null);
      setOpenId(circleId);
    }
  }

  function planButton({ id, name, planId }: CircleForMovie) {
    const isOpen = openId === id;
    // Tells apart what would otherwise be the same button in every row.
    const which = isInSeveral ? (
      <span className="sr-only">{isOpen ? `the form for ${name}` : `with ${name}`}</span>
    ) : null;

    return planId ? <ButtonLink href={planHref(planId)}>See the plan{' '}{which}</ButtonLink> : (
      <Button
        aria-expanded={isOpen}
        disabled={isAsking || openingId !== null}
        onClick={() => void toggle(id)}
      >
        {openingId === id ? 'Opening…' : isOpen ? 'Close' : 'Plan a time'}{' '}{which}
      </Button>
    );
  }

  const namesOf = ({ friends }: CircleForMovie) => friends.map(({ name }) => name).join(', ');
  const heading = <h2 className="text-base font-semibold text-ink">Friends who want to see it</h2>;
  const box = 'rounded-xl border border-accent/30 bg-accent-soft p-4 [overflow-wrap:anywhere] sm:px-6';
  const row = 'flex flex-wrap items-center justify-between gap-x-6 gap-y-3';

  return (
    <>
      {isInSeveral ? (
        <section className={box}>
          {heading}
          <ul className="mt-1 divide-y divide-accent/30">
            {circles.map((circle) => (
              <li key={circle.id} className={`${row} py-3 last:pb-0`}>
                <div className="min-w-0 text-sm text-ink">
                  <p className="font-semibold">{circle.name}</p>
                  <p>{namesOf(circle)}</p>
                </div>
                {planButton(circle)}
              </li>
            ))}
          </ul>
        </section>
      ) : (
        <section className={`${row} ${box}`}>
          <div className="min-w-0">
            {heading}
            <p className="mt-1 text-sm text-ink">{namesOf(circles[0])}</p>
          </div>
          {planButton(circles[0])}
        </section>
      )}

      {circles.map((circle) => (
        <PlanForm
          key={circle.id}
          circle={circle}
          isAsking={isAsking}
          isOpen={openId === circle.id}
          movie={movie}
          namesCircle={isInSeveral}
          onAsking={setIsAsking}
          showtimesEnabled={showtimesEnabled}
        />
      ))}
    </>
  );
}
