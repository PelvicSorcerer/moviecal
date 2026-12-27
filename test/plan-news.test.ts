/** MOV-662: who hears about a change to a plan, and in which words. */
import { describe, expect, it } from 'vitest';

import {
  answeredNews, cancelledNews, pickedNews, planNewsText, startedNews, type PlanNews,
} from '../src/lib/friends/plan-news';
import type { PlanAnswer, PlanView } from '../src/lib/friends/plan-types';

type Person = PlanView['people'][number];
const person = (id: string, answer: PlanAnswer = 'none', going: boolean | null = null): Person => ({
  answer, going, id, isYou: id === 'ana', name: id[0].toUpperCase() + id.slice(1),
});
const time = (id: string, startsAt: string) => ({
  bookingUrl: null, city: 'Memphis', format: null, id, isPast: false, markedBy: [], startsAt,
  theaterName: 'Malco Grill', ticketsUrl: null, timeZone: 'America/Chicago',
});
/** A plan as Ana sees it. */
const plan = (people: Person[], change: Partial<PlanView> = {}): PlanView => ({
  canManage: true, credits: [], id: 'plan-id', isOver: false,
  movie: { id: 1, overview: null, posterPath: null, releaseDate: null, title: 'Dune: Part Three', tmdbId: 2 },
  people, pickedTimeId: null, startedBy: 'ana',
  times: [time('sat', '2027-01-09T19:00'), time('sun', '2027-01-10T00:05')], ...change,
});
const told = (news: PlanNews | null) =>
  news?.recipients.map(({ isGoing, memberId }) => (isGoing ? `${memberId} going` : memberId));

describe('who is told', () => {
  it('is everyone asked, when a plan is started', () => {
    expect(told(startedNews(plan([person('ana'), person('ben'), person('cat')])))).toEqual(['ben', 'cat']);
  });

  it('is whoever runs the plan, when the last of the others answers', () => {
    const news = (before: Person[], after: Person[], change = {}) =>
      told(answeredNews(plan(before), plan(after, change), 'ben'));
    const [ana, ben, cat] = ['ana', 'ben', 'cat'].map((id) => person(id));
    const [anaDid, catDid] = [person('ana', 'times'), person('cat', 'not_this_time')];

    expect(news([ana, ben, catDid], [anaDid, ben, catDid])).toEqual(['ben']);
    // In charge of the circle without being in the plan.
    expect(news([ana, catDid], [anaDid, catDid])).toEqual(['ben']);
    expect(news([ana, ben, cat], [anaDid, ben, cat])).toBeUndefined();
    // A changed answer, and one taken back.
    expect(news([anaDid, ben, catDid], [anaDid, ben, catDid])).toBeUndefined();
    expect(news([anaDid, ben, catDid], [ana, ben, catDid])).toBeUndefined();
    expect(news([ana, ben, catDid], [anaDid, ben, catDid], { pickedTimeId: 'sat' })).toBeUndefined();
  });

  it('is never the person who did it', () => {
    const [before, after] = [[person('ana'), person('ben', 'times')], [person('ana', 'times'), person('ben', 'times')]];

    expect(answeredNews(plan(before), plan(after), 'ana')).toBeNull();
    expect(startedNews(plan([person('ana')]))).toBeNull();
    expect(cancelledNews(plan([person('ana')]))).toBeNull();
  });

  it('is everyone but those who said not this time, when a time is picked', () => {
    const before = plan([person('ana'), person('ben', 'times'), person('cat', 'not_this_time'), person('dan')]);
    const after = plan([
      person('ana', 'none', false), person('ben', 'times', true),
      person('cat', 'not_this_time', false), person('dan', 'none', false),
    ], { pickedTimeId: 'sat' });
    const news = pickedNews(before, after, 'sat');

    expect(told(news)).toEqual(['ben going', 'dan']);
    expect(news).toMatchObject({
      kind: 'picked', time: { startsAt: '2027-01-09T19:00', timeZone: 'America/Chicago' },
    });
    expect(pickedNews(after, after, 'sat')).toBeNull();
    // Someone picked another time in the meantime, and that is the news.
    expect(pickedNews(before, plan(after.people, { pickedTimeId: 'sun' }), 'sat')).toBeNull();
  });

  it('is also anyone who was going, when the time changes or the plan is cancelled', () => {
    const before = plan([
      person('ana', 'times', true), person('ben', 'times', false),
      person('cat', 'not_this_time', true), person('dan', 'not_this_time', false),
    ], { pickedTimeId: 'sat' });
    const after = plan(before.people.map((one) => ({ ...one, going: one.id === 'ben' })), { pickedTimeId: 'sun' });

    expect(pickedNews(before, after, 'sun')).toMatchObject({ kind: 'changed' });
    expect(told(pickedNews(before, after, 'sun'))).toEqual(['ben going', 'cat']);
    expect(told(cancelledNews(before))).toEqual(['ben', 'cat going']);
    expect(cancelledNews({ ...before, isOver: true })).toBeNull();
  });
});

describe('the words', () => {
  const news: PlanNews = {
    actorName: 'Ana', kind: 'started', movieTitle: 'Dune: Part Three', planId: 'plan-id',
    recipients: [], time: null,
  };
  const sat = { startsAt: '2027-01-09T19:00', timeZone: 'America/Chicago' };

  it.each([
    [{}, false, 'Ana wants to see Dune: Part Three',
      'Mark the times that work for you, or say not this time.'],
    [{ kind: 'answered' }, false, 'Everyone has answered', 'You can pick a time for Dune: Part Three.'],
    [{ kind: 'picked', time: sat }, true, 'Dune: Part Three: Sat, Jan 9 at 7:00 PM',
      'You’re going. Can’t make it? Drop out in the app.'],
    [{ kind: 'changed', time: { ...sat, startsAt: '2027-01-10T00:05' } }, false,
      'New time for Dune: Part Three: Sun, Jan 10 at 12:05 AM',
      'Join in the app if you’d like to come.'],
    [{ kind: 'cancelled' }, true, 'Ana cancelled the plan for Dune: Part Three',
      'There’s nothing you need to do.'],
    [{ actorName: null, kind: 'cancelled' }, false, 'The plan for Dune: Part Three was cancelled',
      'There’s nothing you need to do.'],
  ] as const)('are right for %j', (change, isGoing, title, body) => {
    expect(planNewsText({ ...news, ...change } as PlanNews, isGoing)).toEqual({ body, title });
  });

  it('shorten a very long title without splitting a character', () => {
    expect(planNewsText({ ...news, movieTitle: '🎬'.repeat(300) }, false).title)
      .toBe(`Ana wants to see ${'🎬'.repeat(39)}…`);
  });
});
