import { describe, expect, it } from 'vitest';

import {
  answerWith, canAnswer, canJoin, canPick, describeAnswers, describeCancelling, describeGoing,
  describeNotified, describePick, describePlan, hasAnswer, listGoing, withAnswer,
} from '../src/app/friends/plans/plan-words';
import type { PlanView } from '../src/lib/friends/plan-types';

const time = (id: string, startsAt: string, markedBy: string[]) => ({
  bookingUrl: null, city: null, format: null, id, isPast: false, markedBy, startsAt,
  theaterName: 'Malco Grill', ticketsUrl: null, timeZone: 'America/Chicago',
});
const people: PlanView['people'] = [
  { answer: 'times', going: null, id: 'ben', isYou: false, name: 'Ben' },
  { answer: 'none', going: null, id: 'ana', isYou: true, name: 'Ana' },
  { answer: 'not_this_time', going: null, id: 'cat', isYou: false, name: 'Cat' },
];
const plan: PlanView = {
  canManage: true, circle: { id: 'circle', name: 'Film club' }, credits: [], id: 'plan', isOver: false,
  movie: { id: 1, overview: null, posterPath: null, releaseDate: null, title: 'The Matrix', tmdbId: 603 },
  people, pickedTimeId: null, startedBy: 'ana',
  times: [time('fri', '2027-01-08T19:00', ['ben']), time('sat', '2027-01-09T00:15', [])],
};
const [friday, saturday] = plan.times;

describe('the words of a movie plan', () => {
  it('says where a plan stands, on the theater’s clock', () => {
    expect(describePlan(plan)).toBe('2 friends have answered');
    expect(describeAnswers(plan)).toEqual(['Ben marked times.', 'Cat said not this time.']);
    const picked = { ...plan, pickedTimeId: 'sat', people: people.map((each) => ({ ...each, going: each.isYou })) };
    expect(describePlan(picked)).toBe('Sat, Jan 9, 12:15 AM · You’re going');
    expect(describeGoing(picked)).toBe('You’re going');
    expect(listGoing(picked).map(({ name, text }) => `${name}: ${text}`))
      .toEqual(['You: Going', 'Ben: Not going', 'Cat: Not this time']);
    expect([canAnswer(plan), canAnswer(picked), canJoin(picked), canPick({ ...plan, isOver: true })])
      .toEqual([true, false, false, false]);
  });

  it('works out the whole answer from one press, and shows it', () => {
    const input = answerWith(plan, 'sat');
    expect(input).toEqual({ notThisTime: false, timeIds: ['sat'] });
    const now = withAnswer(plan, input);
    expect(now.times.map(({ markedBy }) => markedBy)).toEqual([['ben'], ['ana']]);
    expect([hasAnswer(now, input), hasAnswer(plan, input)]).toEqual([true, false]);
    expect(answerWith(now, 'sat').timeIds).toEqual([]);
  });

  it('says who a pick affects, and who hears about it', () => {
    expect(describePick(plan, friday)).toBe('Ben would be going. Anyone can still join or drop out.');
    expect(describePick(plan, saturday)).toMatch(/^Nobody marked this time/);
    expect(describeNotified(plan)).toBe('MovieCal notifies friends who turned on notifications in the iPhone app, except Cat, who said not this time.');
    expect(describeNotified({ ...plan, people: people.slice(1) })).toBe('MovieCal won’t notify Cat, who said not this time.');
    expect(describeCancelling({ ...plan, isOver: true })).toBe('It goes away for Ben and Cat too. This can’t be undone.');
  });
});
