import type { PlanView } from './plan-types';

export type PlanNewsKind = 'started' | 'answered' | 'picked' | 'changed' | 'cancelled';

/** Something about a plan that others hear about on their phones, for the server only. */
export interface PlanNews {
  /** Who did it, as typed for the circle. Null when they aren't in the plan themselves. */
  actorName: string | null;
  kind: PlanNewsKind;
  movieTitle: string;
  planId: string;
  /** Never the person who did it. */
  recipients: Array<{ isGoing: boolean; memberId: string }>;
  /** The picked time, on the theater's clock. */
  time: { startsAt: string; timeZone: string } | null;
}

/** Long enough for nearly every movie, short enough that a time after it still shows. */
const TITLE_LENGTH = 40;

/** What happened to a plan, or null when there is nobody to tell. */
function newsFor(
  plan: PlanView,
  kind: PlanNewsKind,
  memberIds: string[],
  time: PlanNews['time'] = null,
): PlanNews | null {
  return memberIds.length === 0 ? null : {
    actorName: plan.people.find(({ isYou }) => isYou)?.name ?? null,
    kind,
    movieTitle: plan.movie.title,
    planId: plan.id,
    recipients: memberIds.map((memberId) => ({
      isGoing: plan.people.some(({ going, id }) => id === memberId && going === true),
      memberId,
    })),
    time,
  };
}

/** Everyone else, except those who said not this time and weren't going anyway. */
function othersInterested(plan: PlanView, before = plan): string[] {
  return plan.people
    .filter(({ answer, id, isYou }) => !isYou && (
      answer !== 'not_this_time'
      || before.people.some((person) => person.id === id && person.going === true)
    ))
    .map(({ id }) => id);
}

export function startedNews(plan: PlanView): PlanNews | null {
  return newsFor(plan, 'started', plan.people.filter(({ isYou }) => !isYou).map(({ id }) => id));
}

/**
 * For whoever runs the plan, when the last of the others answers. They needn't
 * have answered themselves: the app doesn't ask them to.
 */
export function answeredNews(
  before: PlanView,
  after: PlanView,
  managerId: string,
): PlanNews | null {
  const me = before.people.find(({ isYou }) => isYou);
  const isLast = me?.answer === 'none' && me.id !== managerId
    && after.pickedTimeId === null
    && after.people.every(({ answer, id }) => answer !== 'none' || id === managerId);

  return isLast ? newsFor(after, 'answered', [managerId]) : null;
}

/** Nothing for the time that was picked already, or if another was picked since. */
export function pickedNews(before: PlanView, after: PlanView, timeId: string): PlanNews | null {
  const time = after.times.find(({ id }) => id === timeId);

  if (!time || before.pickedTimeId === timeId || after.pickedTimeId !== timeId) {
    return null;
  }

  const kind = before.pickedTimeId === null ? 'picked' : 'changed';
  const { startsAt, timeZone } = time;

  return newsFor(after, kind, othersInterested(after, before), { startsAt, timeZone });
}

export function cancelledNews(plan: PlanView): PlanNews | null {
  return plan.isOver ? null : newsFor(plan, 'cancelled', othersInterested(plan));
}

function shorten(title: string): string {
  const characters = [...title];

  return characters.length > TITLE_LENGTH
    ? `${characters.slice(0, TITLE_LENGTH - 1).join('').trimEnd()}…` : title;
}

/** Such as "Sat, Jan 9 at 7:00 PM". The clock is read as if it were UTC, so it never shifts. */
function showTime(startsAt: string): string {
  const show = (options: Intl.DateTimeFormatOptions) =>
    new Date(`${startsAt}:00Z`).toLocaleString('en-US', { ...options, timeZone: 'UTC' });
  const day = show({ day: 'numeric', month: 'short', weekday: 'short' });

  return `${day} at ${show({ hour: 'numeric', minute: '2-digit' }).replace(/\s/g, ' ')}`;
}

/**
 * The words on the phone. A lock screen can be read by others, and Apple handles
 * the text, so never the theater, who else is going or the circle's name.
 */
export function planNewsText(
  { actorName, kind, movieTitle, time }: PlanNews,
  isGoing: boolean,
): { body: string; title: string } {
  const movie = shorten(movieTitle);
  const when = time ? showTime(time.startsAt) : '';
  const forTime = isGoing
    ? 'You’re going. Can’t make it? Drop out in the app.'
    : 'Join in the app if you’d like to come.';

  switch (kind) {
    case 'started':
      return {
        body: 'Mark the times that work for you, or say not this time.',
        title: `${actorName ?? 'A friend'} wants to see ${movie}`,
      };
    case 'answered':
      return { body: `You can pick a time for ${movie}.`, title: 'Everyone has answered' };
    case 'picked':
      return { body: forTime, title: `${movie}: ${when}` };
    case 'changed':
      return { body: forTime, title: `New time for ${movie}: ${when}` };
    case 'cancelled':
      return {
        body: 'There’s nothing you need to do.',
        title: actorName
          ? `${actorName} cancelled the plan for ${movie}`
          : `The plan for ${movie} was cancelled`,
      };
  }
}
