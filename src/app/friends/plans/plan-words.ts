import type { PlanView } from '../../../lib/friends/plan-types';

// Who can do what in a plan, and how it is said, as in the app (MoviePlan.swift and
// PlanAnswers.swift). The words never press anyone: marking a time is no promise.

export type PlanPerson = PlanView['people'][number];
export type PlanTime = PlanView['times'][number];
export interface PlanAnswerInput extends Record<string, unknown> {
  notThisTime: boolean;
  timeIds: string[];
}

/** Undefined for someone who took the plan over without having been asked. */
export const findYou = ({ people }: PlanView) => people.find(({ isYou }) => isYou);
export const findPicked = ({ pickedTimeId, times }: PlanView) =>
  times.find(({ id }) => id === pickedTimeId);
export const friendsIn = ({ people }: PlanView) => people.filter(({ isYou }) => !isYou);

export const canAnswer = (plan: PlanView) =>
  findYou(plan) !== undefined && plan.pickedTimeId === null && !plan.isOver;
export const isPickable = (plan: PlanView, time: PlanTime) =>
  !time.isPast && time.id !== plan.pickedTimeId;
export const canPick = (plan: PlanView) =>
  plan.canManage && !plan.isOver && plan.times.some((time) => isPickable(plan, time));
export const canDropOut = (plan: PlanView) =>
  findYou(plan)?.going === true && findPicked(plan) !== undefined && !plan.isOver;
export const canJoin = (plan: PlanView) =>
  findYou(plan)?.going === false && findPicked(plan)?.isPast === false && !plan.isOver;

export const isMarked = (plan: PlanView, { markedBy }: PlanTime) =>
  markedBy.includes(findYou(plan)?.id ?? '');

const markedIds = (plan: PlanView) =>
  plan.times.filter((time) => isMarked(plan, time)).map(({ id }) => id);

/** The answer after pressing a time. */
export const answerWith = (plan: PlanView, timeId: string): PlanAnswerInput => ({
  notThisTime: false,
  timeIds: plan.times
    .filter((time) => (time.id === timeId) !== isMarked(plan, time))
    .map(({ id }) => id),
});

/** Whether the plan has this as the person's answer. */
export const hasAnswer = (plan: PlanView, { notThisTime, timeIds }: PlanAnswerInput) =>
  (findYou(plan)?.answer === 'not_this_time') === notThisTime
  && [...markedIds(plan)].sort().join() === [...timeIds].sort().join();

const withYou = (plan: PlanView, change: Partial<PlanPerson>): PlanView => ({
  ...plan, people: plan.people.map((person) => (person.isYou ? { ...person, ...change } : person)),
});

export const withGoing = (plan: PlanView, going: boolean) => withYou(plan, { going });

/** The plan as it looks with another answer. */
export function withAnswer(plan: PlanView, { notThisTime, timeIds }: PlanAnswerInput): PlanView {
  const you = findYou(plan)?.id ?? '';
  const answer = notThisTime ? 'not_this_time' : timeIds.length > 0 ? 'times' : 'none';

  return {
    ...withYou(plan, { answer }),
    times: plan.times.map((time) => ({
      ...time,
      markedBy: [
        ...time.markedBy.filter((id) => id !== you), ...(timeIds.includes(time.id) ? [you] : []),
      ],
    })),
  };
}

/** The theater's own clock, read as if it were UTC so that it is never converted. */
export function showClock(startsAt: string, options: Intl.DateTimeFormatOptions): string {
  return new Date(`${startsAt}:00Z`)
    .toLocaleString('en-US', { ...options, timeZone: 'UTC' })
    .replace(/\s/g, ' ');
}

/** "Friday, January 8" */
export const showDay = ({ startsAt }: Pick<PlanTime, 'startsAt'>) =>
  showClock(startsAt, { day: 'numeric', month: 'long', weekday: 'long' });
/** "7:00 PM" */
export const showHour = ({ startsAt }: Pick<PlanTime, 'startsAt'>) =>
  showClock(startsAt, { hour: 'numeric', minute: '2-digit' });
export const showPlace = ({ format, theaterName }: Pick<PlanTime, 'format' | 'theaterName'>) =>
  [theaterName, format].filter(Boolean).join(', ');

/** "Sam, Priya, and Nina" */
export const inWords = (names: string[]) => (names.length > 2
  ? `${names.slice(0, -1).join(', ')}, and ${names[names.length - 1]}` : names.join(' and '));
const shownName = ({ isYou, name }: PlanPerson) => (isYou ? 'You' : name);
const namesOf = (people: PlanPerson[]) => inWords(people.map(shownName));
const youFirst = (people: PlanPerson[]) =>
  [...people].sort((left, right) => Number(right.isYou) - Number(left.isYou));

const markedPeople = ({ people }: PlanView, { markedBy }: PlanTime) =>
  youFirst(people.filter(({ id }) => markedBy.includes(id)));

/** Who marked a time, or nothing when nobody did. */
export const describeMarks = (plan: PlanView, time: PlanTime) => namesOf(markedPeople(plan, time));

/** Everyone in the plan once a time is picked, with those who are going first. */
export function listGoing(plan: PlanView): Array<{ id: string; name: string; text: string }> {
  const texts = { none: 'No answer yet', not_this_time: 'Not this time', times: 'Not going' };

  return youFirst(plan.people)
    .sort((left, right) => Number(right.going === true) - Number(left.going === true))
    .map((person) => ({
      id: person.id,
      name: shownName(person),
      text: person.going ? 'Going' : texts[person.answer],
    }));
}

/** The row on the Friends page. The person's own answer doesn't count. */
export function describePlan(plan: PlanView): string {
  const picked = findPicked(plan);

  if (picked) {
    const day = showClock(picked.startsAt, { day: 'numeric', month: 'short', weekday: 'short' });

    return `${day}, ${showHour(picked)}${findYou(plan)?.going ? ' · You’re going' : ''}`;
  }

  const count = friendsIn(plan).filter(({ answer }) => answer !== 'none').length;

  if (count === 0) return 'No answers yet';

  return count === 1 ? '1 friend has answered' : `${count} friends have answered`;
}

/** Who has answered, one sentence for each kind of answer. */
export function describeAnswers(plan: PlanView): string[] {
  const those = (kind: PlanPerson['answer']) =>
    friendsIn(plan).filter(({ answer }) => answer === kind);
  const [marked, declined, waiting] = [those('times'), those('not_this_time'), those('none')];

  return [
    marked.length > 0 ? `${namesOf(marked)} marked times.` : '',
    declined.length > 0 ? `${namesOf(declined)} said not this time.` : '',
    waiting.length > 0
      ? `${namesOf(waiting)} ${waiting.length === 1 ? 'hasn’t' : 'haven’t'} answered yet.` : '',
  ].filter(Boolean);
}

/** Above the picked time. */
export function describeGoing(plan: PlanView): string {
  const you = findYou(plan);

  if (you?.going) return 'You’re going';

  return !you || you.answer === 'none' ? 'The time is set' : 'You’re not going';
}

/** Who picking a time affects. */
export function describePick(plan: PlanView, time: PlanTime): string {
  const goers = markedPeople(plan, time);
  const losing = youFirst(plan.people)
    .filter(({ going, id }) => going === true && !time.markedBy.includes(id));

  return [
    goers.length > 0
      ? `${namesOf(goers)} would be going.`
      : 'Nobody marked this time, so nobody would be going yet.',
    losing.length > 0 ? `${namesOf(losing)} would no longer be going.` : '',
    'Anyone can still join or drop out.',
  ].filter(Boolean).join(' ');
}

const NOTIFIES = 'MovieCal notifies friends who turned on notifications in the iPhone app.';

/**
 * Who hears that a time is picked or changed, or that the plan is cancelled, as the
 * server decides it (`plan-news.ts`). Read it before the change: someone going to
 * the old time hears about the new one. Empty when there is nobody to tell.
 */
export function describeNotified(plan: PlanView): string {
  const friends = friendsIn(plan);

  if (plan.isOver || friends.length === 0) return '';

  const leftOut = friends.filter(({ answer, going }) => answer === 'not_this_time' && !going);
  const names = `${namesOf(leftOut)}, who said not this time.`;

  if (leftOut.length === friends.length) return `MovieCal won’t notify ${names}`;

  return leftOut.length > 0 ? `${NOTIFIES.slice(0, -1)}, except ${names}` : NOTIFIES;
}

export function describeCancelling(plan: PlanView): string {
  const friends = friendsIn(plan);

  return [
    friends.length > 0
      ? `It goes away for ${namesOf(friends)} too.` : 'The plan and its times go away.',
    describeNotified(plan),
    'This can’t be undone.',
  ].filter(Boolean).join(' ');
}

/** For the group chat. Reads well on its own. */
export const writePickedMessage = ({ movie }: PlanView, time: PlanTime) =>
  `The time for ${movie.title} is ${showDay(time)} at ${showHour(time)}, at ${showPlace(time)}. `
  + 'If you can’t make it, that’s fine. You can say so on the Friends page in MovieCal.';

/** The same for a plan that was just started. */
export const writeAskedMessage = ({ movie }: PlanView) =>
  `Want to see ${movie.title} together? I picked some times to choose from. `
  + 'Open Friends in MovieCal to see them.';
